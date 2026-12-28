/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry
 *
 * The registry of configuration types (`src/ops/ConfigTypeRegistry.ts`) is one list that a person keeps by hand. These
 * tests keep it honest: a module of `src/ops` that exports a function whose name starts with `pull` or `push` (a pull
 * to a file set, a push from one) must have a descriptor in the list that names that function, or the test fails and says
 * which function it is. The list holds the types that the modules own and the real source passes; a fixture source stands in
 * for a module that has no descriptor.
 *
 * A module counts as listed when the `pull` or the `push` function of a descriptor has the name of one of its exported pull
 * and push functions. Hermetic: it reads the sources of `src/ops` and nothing else.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  importSpecifiersOf,
  NODE_IO_MODULES,
} from '../test/exportFileFormat/importsOf';
import { parsedSource, typeAlias } from '../test/utils/SourceText';
import { type VirtualFile, type VirtualFileSet } from '../utils/FileSetUtils';
import { getHelpMetadata } from '../utils/HelpUtils';
import {
  agentsConfigType,
  aiAgentsConfigType,
  pullAgentsConfig,
  pullAiAgentsConfig,
  pullSoftwarePublishersConfig,
  pushAgentsConfig,
  pushAiAgentsConfig,
  pushSoftwarePublishersConfig,
  softwarePublishersConfigType,
} from './AgentOps';
import {
  authenticationSettingsConfigType,
  pullAuthenticationSettingsConfig,
  pushAuthenticationSettingsConfig,
} from './AuthenticationSettingsOps';
import {
  circlesOfTrustConfigType,
  pullCirclesOfTrustConfig,
  pushCirclesOfTrustConfig,
} from './CirclesOfTrustOps';
import {
  cspConfigType,
  pullCspConfig,
  pushCspConfig,
} from './cloud/EnvContentSecurityPolicyOps';
import {
  cookieDomainsConfigType,
  pullCookieDomainsConfig,
  pushCookieDomainsConfig,
} from './cloud/EnvCookieDomainsOps';
import {
  igaWorkflowsConfigType,
  pullIgaWorkflowsConfig,
  pushIgaWorkflowsConfig,
} from './cloud/iga/IgaWorkflowOps';
import {
  pullSecretsConfig,
  pushSecretsConfig,
  secretsConfigType,
} from './cloud/SecretsOps';
import {
  pullTelemetryConfig,
  pushTelemetryConfig,
  telemetryConfigType,
} from './cloud/TelemetryOps';
import {
  pullVariablesConfig,
  pushVariablesConfig,
  variablesConfigType,
} from './cloud/VariablesOps';
import {
  ConfigTypeRegistry,
  type ConfigTypeDescriptor,
} from './ConfigTypeRegistry';
import {
  connectorDefinitionsConfigType,
  pullConnectorDefinitionsConfig,
  pushConnectorDefinitionsConfig,
} from './ConnectorOps';
import {
  emailTemplatesConfigType,
  pullEmailTemplatesConfig,
  pushEmailTemplatesConfig,
} from './EmailTemplateOps';
import {
  accessConfigType,
  auditConfigType,
  connectorServersConfigType,
  emailProviderConfigType,
  endpointsConfigType,
  idmAuthenticationConfigType,
  kbaConfigType,
  localesConfigType,
  orgPrivilegesConfigType,
  passwordPolicyConfigType,
  pullAccessConfig,
  pullAuditConfig,
  pullConnectorServersConfig,
  pullEmailProviderConfig,
  pullEndpointsConfig,
  pullIdmAuthenticationConfig,
  pullKbaConfig,
  pullLocalesConfig,
  pullOrgPrivilegesConfig,
  pullPasswordPolicyConfig,
  pullSchedulesConfig,
  pullTermsAndConditionsConfig,
  pullUiConfig,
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
  schedulesConfigType,
  termsAndConditionsConfigType,
  uiConfigType,
} from './IdmConfigOps';
import {
  internalRolesConfigType,
  pullInternalRolesConfig,
  pushInternalRolesConfig,
} from './InternalRoleOps';
import { journeysConfigType, pullJourneys, pushJourneys } from './JourneyOps';
import {
  pullServiceObjectsConfig,
  pushServiceObjectsConfig,
  serviceObjectsConfigType,
} from './ManagedObjectOps';
import {
  managedObjectsConfigType,
  pullManagedObjectsConfig,
  pushManagedObjectsConfig,
} from './ManagedObjectSchemaOps';
import {
  connectorMappingsConfigType,
  pullConnectorMappingsConfig,
  pushConnectorMappingsConfig,
} from './MappingOps';
import {
  customNodesConfigType,
  pullCustomNodesConfig,
  pushCustomNodesConfig,
} from './NodeOps';
import {
  cimdProfilesConfigType,
  pullCimdProfilesConfig,
  pushCimdProfilesConfig,
} from './OAuth2CIMDProfileOps';
import {
  oauth2ClientsConfigType,
  pullOAuth2ClientsConfig,
  pushOAuth2ClientsConfig,
} from './OAuth2ClientOps';
import {
  pullTrustedJwtIssuersConfig,
  pushTrustedJwtIssuersConfig,
  trustedJwtIssuersConfigType,
} from './OAuth2TrustedJwtIssuerOps';
import {
  type FileSetPull,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import {
  policySetsConfigType,
  pullPolicySetsConfig,
  pushPolicySetsConfig,
} from './PolicySetOps';
import {
  pullRemoteProxiesConfig,
  pushRemoteProxiesConfig,
  remoteProxiesConfigType,
} from './RemoteProxyOps';
import {
  pullSaml2ProvidersConfig,
  pushSaml2ProvidersConfig,
  saml2ProvidersConfigType,
} from './Saml2Ops';
import {
  pullScriptsConfig,
  pushScriptsConfig,
  scriptsConfigType,
} from './ScriptOps';
import {
  pullSecretMappingsConfig,
  pushSecretMappingsConfig,
  secretMappingsConfigType,
} from './SecretStoreOps';
import {
  corsConfigType,
  pullCorsConfig,
  pullServicesConfig,
  pushCorsConfig,
  pushServicesConfig,
  servicesConfigType,
} from './ServiceOps';
import {
  pullThemesConfig,
  pushThemesConfig,
  themesConfigType,
} from './ThemeOps';

/** The names of the functions that the registry has to know. */
const PULL_OR_PUSH = /^(pull|push)[A-Z]/;

/**
 * The names that a source file exports at its top level: functions, variables, and the names of `export { a, b as c }`.
 * @param {string} source the text of the source file
 * @returns {string[]} the exported names, in the order of the file
 */
function exportedNames(source: string): string[] {
  const parsed = ts.createSourceFile(
    'module.ts',
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const names: string[] = [];
  for (const statement of parsed.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name &&
      statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      names.push(statement.name.text);
    } else if (
      ts.isVariableStatement(statement) &&
      statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          names.push(declaration.name.text);
        }
      }
    } else if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const specifier of statement.exportClause.elements) {
        if (!specifier.isTypeOnly) names.push(specifier.name.text);
      }
    }
  }
  return names;
}

/**
 * The exported pull and push functions that no descriptor names.
 * @param {Record<string, string>} sources the text of each module, by its path
 * @param {Pick<ConfigTypeDescriptor, 'pull' | 'push'>[]} descriptors the registry
 * @returns {{ file: string; name: string }[]} the functions that are not listed
 */
function unlistedPullAndPush(
  sources: Record<string, string>,
  descriptors: Pick<ConfigTypeDescriptor, 'pull' | 'push'>[]
): { file: string; name: string }[] {
  const listed = new Set(
    descriptors.flatMap((d) => [d.pull?.name, d.push?.name]).filter(Boolean)
  );
  const unlisted: { file: string; name: string }[] = [];
  for (const [file, source] of Object.entries(sources)) {
    for (const name of exportedNames(source)) {
      if (PULL_OR_PUSH.test(name) && !listed.has(name)) {
        unlisted.push({ file, name });
      }
    }
  }
  return unlisted;
}

/** The sources of `src/ops`, by path relative to `src/ops`, without tests and declarations. */
function opsSources(): Record<string, string> {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const sources: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.d.ts')
      ) {
        sources[path.slice(root.length)] = readFileSync(path, 'utf8');
      }
    }
  };
  walk(root);
  return sources;
}

/** A function with the name that a type module would give it. */
async function pullToys(): Promise<PullResult> {
  return { fileSet: { files: [], ownedFolders: [] }, findings: [] };
}
async function pushToys(): Promise<PushOutcome[]> {
  return [];
}
async function pullOther(): Promise<PullResult> {
  return { fileSet: { files: [], ownedFolders: [] }, findings: [] };
}

const toy = (own: Partial<ConfigTypeDescriptor>): ConfigTypeDescriptor => ({
  key: 'toys',
  secrets: 'none',
  scope: 'realm',
  isStatic: false,
  deployments: ['cloud', 'forgeops', 'classic'],
  exportOrder: 1,
  importOrder: 1,
  ...own,
});

describe('the registry of configuration types', () => {
  it('is a list, and a descriptor has the fields of the design', () => {
    const descriptor: ConfigTypeDescriptor = toy({
      pull: pullToys,
      push: pushToys,
      export: async () => ({}),
      import: async () => ({}),
    });

    expect(Array.isArray(ConfigTypeRegistry)).toBe(true);
    expect(Object.keys(descriptor).sort()).toEqual([
      'deployments',
      'export',
      'exportOrder',
      'import',
      'importOrder',
      'isStatic',
      'key',
      'pull',
      'push',
      'scope',
      'secrets',
    ]);
  });

  it('types the pull and the push of a descriptor: a pull gives a file set and its findings, a push gives outcomes', () => {
    // a type error of a test file is not reported by a test run, so the declaration is read as text: the functions that
    // an owner module gives are checked by the compiler against these two types when the library is built
    const declaration = parsedSource('ops/OpsTypes.ts').statements.find(
      (statement): statement is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(statement) &&
        statement.name.text === 'ConfigTypeDescriptor'
    );
    const typeOf = (member: string): string | undefined =>
      declaration?.members
        .find((m) => m.name?.getText() === member)
        ?.getChildren()
        .find(
          (child) => ts.isTypeReferenceNode(child) || ts.isUnionTypeNode(child)
        )
        ?.getText();

    // a pull gives the whole file set, or, for an unbounded type, its pages
    expect(typeOf('pull')).toBe('FileSetPull | FileSetPagedPull');
    expect(typeOf('push')).toBe('FileSetPush');
    // the two types say what the owner modules give: the file set and the findings of a pull, the outcomes of a push
    const types = parsedSource('ops/OpsTypes.ts')
      .getText()
      .replace(/\s+/g, ' ');
    expect(types).toContain('}) => Promise<PullResult>');
    expect(types).toContain('}) => AsyncIterable<PullPage>');
    expect(types).toContain('}) => Promise<PushOutcome[]>');
  });

  it('types the push of a descriptor with the reader and the state and nothing else: no member of the options of `FileSetPush` is a callback', () => {
    const push = typeAlias('ops/OpsTypes.ts', 'FileSetPush');
    const options = ts.isFunctionTypeNode(push.type)
      ? push.type.parameters[0]?.type
      : undefined;
    const members =
      options && ts.isTypeLiteralNode(options)
        ? options.members.map((member) => member.name?.getText())
        : [];

    expect(members).toEqual(['reader', 'state']);
    expect(push.getText()).not.toMatch(/callback/i);
  });

  it('gives no push of a file set a parameter that is a callback: no `push` method of the generated help has one', () => {
    const pushes = getHelpMetadata().filter(({ methodName }) =>
      /^push[A-Z]/.test(methodName)
    );

    // a floor, so that a change of the pattern or of the help cannot make this test look at nothing
    expect(pushes.length).toBeGreaterThanOrEqual(34);
    expect(
      pushes.flatMap(({ methodName, params }) =>
        params
          .filter(({ name }) => /callback/i.test(name))
          .map(({ name }) => `${methodName}(${name})`)
      )
    ).toEqual([]);
  });

  it('types what a pull gives as a file set and a list of findings, and both are required', () => {
    const result = typeAlias('ops/OpsTypes.ts', 'PullResult');
    const members = ts.isTypeLiteralNode(result.type)
      ? result.type.members.filter(ts.isPropertySignature)
      : [];
    const member = (name: string) =>
      members.find((m) => m.name.getText() === name);

    expect(members.map((m) => m.name.getText())).toEqual([
      'fileSet',
      'findings',
    ]);
    expect(member('fileSet')?.type?.getText()).toBe('VirtualFileSet');
    expect(member('findings')?.type?.getText()).toBe('PullFinding[]');
    // a pull that does not say what it found is not a pull: no `?`
    expect(member('fileSet')?.questionToken).toBeUndefined();
    expect(member('findings')?.questionToken).toBeUndefined();
  });

  it('types a finding: what it was, which object, and a message', () => {
    const finding = typeAlias('ops/OpsTypes.ts', 'PullFinding');
    const members = ts.isTypeLiteralNode(finding.type)
      ? finding.type.members.filter(ts.isPropertySignature)
      : [];
    const text = (name: string) =>
      members
        .find((m) => m.name.getText() === name)
        ?.getText()
        .replace(/\s+/g, ' ');

    expect(text('kind')).toBe(
      "kind: 'collision' | 'refused' | 'unreadable' | 'not-of-type' | 'notice';"
    );
    expect(text('id')).toBe('id?: string;');
    expect(text('firstId')).toBe('firstId?: string;');
    // the name of the object, which only a pull that was given a selection sets
    expect(text('name')).toBe('name?: string;');
    expect(text('message')).toBe('message: string;');
    expect(members).toHaveLength(5);
  });

  it('types the volume of a type as bounded or unbounded, and a type that names none is bounded', () => {
    const volume = typeAlias('ops/OpsTypes.ts', 'Volume');
    const descriptor = parsedSource('ops/OpsTypes.ts').statements.find(
      (statement): statement is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(statement) &&
        statement.name.text === 'ConfigTypeDescriptor'
    );
    const member = descriptor?.members.find(
      (m) => m.name?.getText() === 'volume'
    );

    expect(volume.type.getText()).toBe("'bounded' | 'unbounded'");
    expect(member?.getText()).toContain('volume?: Volume;');
    // the types that name no volume (the types that have one object, and the locales, a handful of them) are bounded: the default
    for (const type of [
      accessConfigType,
      kbaConfigType,
      auditConfigType,
      cspConfigType,
      internalRolesConfigType,
      emailProviderConfigType,
      localesConfigType,
      termsAndConditionsConfigType,
      uiConfigType,
      connectorServersConfigType,
      orgPrivilegesConfigType,
      passwordPolicyConfigType,
      authenticationSettingsConfigType,
      secretMappingsConfigType,
      idmAuthenticationConfigType,
      cookieDomainsConfigType,
      cimdProfilesConfigType,
      trustedJwtIssuersConfigType,
      softwarePublishersConfigType,
      agentsConfigType,
      aiAgentsConfigType,
      customNodesConfigType,
      emailTemplatesConfigType,
      endpointsConfigType,
      schedulesConfigType,
      servicesConfigType,
      themesConfigType,
      corsConfigType,
    ]) {
      expect(Object.keys(type)).not.toContain('volume');
    }
  });

  describe('what the compiler refuses (read by tsc over the test files, which a test run does not do)', () => {
    // each line below is a type error that `@ts-expect-error` marks: tsc reports the comment when the line compiles
    const write = (_set: VirtualFileSet): void => undefined;
    const files: VirtualFile[] = [];

    /** Never called: it is here for the compiler. */
    async function probes(pull: FileSetPull, state: never): Promise<void> {
      // a pull that gives a bare file set is not a pull
      // @ts-expect-error a file set is not a PullResult
      const bare: FileSetPull = async () => ({ files, ownedFolders: [] });
      // a result without its findings is not a pull
      // @ts-expect-error findings are required
      const silent: FileSetPull = async () => ({
        fileSet: { files, ownedFolders: [] },
      });
      // the findings of a pull cannot be dropped by handing its result to a writer
      // @ts-expect-error a PullResult is not a file set
      write(await pull({ state }));
      // the right shape compiles
      const right: FileSetPull = async () => ({
        fileSet: { files, ownedFolders: [] },
        findings: [{ kind: 'collision', message: 'a message' }],
      });
      write((await pull({ state })).fileSet);
      // a finding has one of the five reasons
      const unknown: PullResult['findings'] = [
        // @ts-expect-error an unknown reason
        { kind: 'skipped', message: 'x' },
      ];
      void [bare, silent, right, unknown];
    }

    it('is written for the compiler: the probes exist and are not run', () => {
      expect(typeof probes).toBe('function');
    });
  });

  it('lists the KBA configuration, once, with the fields that its owner gave it', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === kbaConfigType)
    ).toHaveLength(1);
    expect(kbaConfigType).toEqual({
      key: 'kba',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 140,
      importOrder: 130,
      pull: pullKbaConfig,
      push: pushKbaConfig,
      secrets: 'none',
    });
  });

  it('lists the access configuration, once, with the fields that its owner gave it', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === accessConfigType)
    ).toHaveLength(1);
    expect(accessConfigType).toEqual({
      key: 'access-config',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 10,
      importOrder: 10,
      pull: pullAccessConfig,
      push: pushAccessConfig,
      secrets: 'none',
    });
  });

  it('lists the audit configuration, once, with the fields that its owner gave it', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === auditConfigType)
    ).toHaveLength(1);
    expect(auditConfigType).toEqual({
      key: 'audit',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 20,
      importOrder: 20,
      pull: pullAuditConfig,
      push: pushAuditConfig,
      secrets: 'replace',
    });
  });

  it('lists the content security policies, once, with the fields that their owner gave them: Cloud only', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === cspConfigType)
    ).toHaveLength(1);
    expect(cspConfigType).toEqual({
      key: 'csp',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 70,
      importOrder: 80,
      pull: pullCspConfig,
      push: pushCspConfig,
      secrets: 'none',
    });
  });

  it('lists the e-mail provider configuration, once, with the fields that its owner gave it', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === emailProviderConfigType)
    ).toHaveLength(1);
    expect(emailProviderConfigType).toEqual({
      key: 'email-provider',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 90,
      importOrder: 100,
      pull: pullEmailProviderConfig,
      push: pushEmailProviderConfig,
      secrets: 'replace',
    });
  });

  it('lists the cookie domains, once, with the fields that its owner gave it: Cloud only', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === cookieDomainsConfigType)
    ).toHaveLength(1);
    expect(cookieDomainsConfigType).toEqual({
      key: 'cookie-domains',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 50,
      importOrder: 60,
      pull: pullCookieDomainsConfig,
      push: pushCookieDomainsConfig,
      secrets: 'none',
    });
  });

  it('lists the IDM authentication configuration, once, with the fields that its owner gave it: ForgeOps only', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === idmAuthenticationConfigType)
    ).toHaveLength(1);
    expect(idmAuthenticationConfigType).toEqual({
      key: 'idm-authentication',
      scope: 'global',
      isStatic: true,
      deployments: ['forgeops'],
      exportOrder: 115,
      importOrder: 125,
      pull: pullIdmAuthenticationConfig,
      push: pushIdmAuthenticationConfig,
      secrets: 'replace',
    });
  });

  it('lists the UI locales, once, with the fields that its owner gave it, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === localesConfigType)
    ).toHaveLength(1);
    expect(localesConfigType).toEqual({
      key: 'locales',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 150,
      importOrder: 140,
      pull: pullLocalesConfig,
      push: pushLocalesConfig,
      secrets: 'none',
    });
  });

  it('lists the connector servers, once, with the fields that its owner gave it', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === connectorServersConfigType)
    ).toHaveLength(1);
    expect(connectorServersConfigType).toEqual({
      key: 'connector-servers',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 210,
      importOrder: 190,
      pull: pullConnectorServersConfig,
      push: pushConnectorServersConfig,
      secrets: 'replace',
    });
  });

  it('lists the internal roles, once, with the fields that their owner gave them: not static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === internalRolesConfigType)
    ).toHaveLength(1);
    expect(internalRolesConfigType).toEqual({
      key: 'internal-roles',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 120,
      importOrder: 1120,
      pull: pullInternalRolesConfig,
      push: pushInternalRolesConfig,
      secrets: 'none',
    });
  });

  it('lists the terms and conditions, once, with the fields that their owner gave them, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === termsAndConditionsConfigType)
    ).toHaveLength(1);
    expect(termsAndConditionsConfigType).toEqual({
      key: 'terms-and-conditions',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 280,
      importOrder: 210,
      pull: pullTermsAndConditionsConfig,
      push: pushTermsAndConditionsConfig,
      secrets: 'none',
    });
  });

  it('lists the UI configuration, once, with the fields that its owner gave it', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === uiConfigType)
    ).toHaveLength(1);
    expect(uiConfigType).toEqual({
      key: 'ui-config',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 300,
      importOrder: 230,
      pull: pullUiConfig,
      push: pushUiConfig,
      secrets: 'none',
    });
  });

  it('lists the organization privileges, once, with the fields that their owner gave them: a type of every realm, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === orgPrivilegesConfigType)
    ).toHaveLength(1);
    expect(orgPrivilegesConfigType).toEqual({
      key: 'org-privileges',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 170,
      importOrder: 160,
      pull: pullOrgPrivilegesConfig,
      push: pushOrgPrivilegesConfig,
      secrets: 'none',
    });
  });

  it('lists the password policy, once, with the fields that its owner gave it: a type of every realm, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === passwordPolicyConfigType)
    ).toHaveLength(1);
    expect(passwordPolicyConfigType).toEqual({
      key: 'password-policy',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 180,
      importOrder: 170,
      pull: pullPasswordPolicyConfig,
      push: pushPasswordPolicyConfig,
      secrets: 'none',
    });
  });

  it('lists the authentication settings, once, with the fields that their owner gave them: every deployment, a type of every realm, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter(
        (type) => type === authenticationSettingsConfigType
      )
    ).toHaveLength(1);
    expect(authenticationSettingsConfigType).toEqual({
      key: 'authn',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 30,
      importOrder: 260,
      pull: pullAuthenticationSettingsConfig,
      push: pushAuthenticationSettingsConfig,
      secrets: 'replace',
    });
  });

  it('lists the secret mappings, once, with the fields that their owner gave them: Cloud only, a type of every realm, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === secretMappingsConfigType)
    ).toHaveLength(1);
    expect(secretMappingsConfigType).toEqual({
      key: 'secret-mappings',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 250,
      importOrder: 240,
      pull: pullSecretMappingsConfig,
      push: pushSecretMappingsConfig,
      secrets: 'none',
    });
  });

  it('lists the CORS configuration, once, with the fields that its owner gave it: a global type, static, offered by every deployment, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === corsConfigType)
    ).toHaveLength(1);
    expect(corsConfigType).toEqual({
      key: 'cors',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 60,
      importOrder: 70,
      pull: pullCorsConfig,
      push: pushCorsConfig,
      secrets: 'none',
    });
  });

  it('lists the managed objects, once, with the fields that their owner gave them: a global type, static, offered by Cloud and ForgeOps, bounded, between the locales and the organization privileges', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === managedObjectsConfigType)
    ).toHaveLength(1);
    expect(managedObjectsConfigType).toEqual({
      key: 'managed-objects',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 160,
      importOrder: 150,
      volume: 'bounded',
      pull: pullManagedObjectsConfig,
      push: pushManagedObjectsConfig,
      secrets: 'replace',
    });
  });

  it('lists the journeys, once, with the fields that their owner gave them: a type of every realm, static, offered by every deployment, in the place after the internal roles of a pull and after the services of a push', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === journeysConfigType)
    ).toHaveLength(1);
    expect(journeysConfigType).toEqual({
      key: 'journeys',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 130,
      importOrder: 280,
      volume: 'bounded',
      pull: pullJourneys,
      push: pushJourneys,
      secrets: 'replace',
    });
  });

  it('lists the services, once, with the fields that their owner gave them: a type of every realm, static, offered by every deployment, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === servicesConfigType)
    ).toHaveLength(1);
    expect(servicesConfigType).toEqual({
      key: 'services',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 270,
      importOrder: 270,
      pull: pullServicesConfig,
      push: pushServicesConfig,
      secrets: 'replace',
    });
  });

  it('lists the themes, once, with the fields that their owner gave them: a type of every realm, static, offered by Cloud and ForgeOps, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === themesConfigType)
    ).toHaveLength(1);
    expect(themesConfigType).toEqual({
      key: 'themes',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 290,
      importOrder: 220,
      pull: pullThemesConfig,
      push: pushThemesConfig,
      secrets: 'none',
    });
  });

  it('lists the CIMD profiles, once, with the fields that their owner gave them: a type of every realm, not static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === cimdProfilesConfigType)
    ).toHaveLength(1);
    expect(cimdProfilesConfigType).toEqual({
      key: 'oauth-cimd-profiles',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 320,
      importOrder: 1320,
      pull: pullCimdProfilesConfig,
      push: pushCimdProfilesConfig,
      secrets: 'replace',
    });
  });

  it('lists the trusted JWT issuers, once, with the fields that their owner gave them: a type of every realm, not static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === trustedJwtIssuersConfigType)
    ).toHaveLength(1);
    expect(trustedJwtIssuersConfigType).toEqual({
      key: 'oauth-issuers',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 330,
      importOrder: 1330,
      pull: pullTrustedJwtIssuersConfig,
      push: pushTrustedJwtIssuersConfig,
      secrets: 'replace',
    });
  });

  it('lists the software publishers, once, with the fields that their owner gave them: a type of every realm, not static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === softwarePublishersConfigType)
    ).toHaveLength(1);
    expect(softwarePublishersConfigType).toEqual({
      key: 'oauth-software-publishers',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 340,
      importOrder: 1340,
      pull: pullSoftwarePublishersConfig,
      push: pushSoftwarePublishersConfig,
      secrets: 'replace',
    });
  });

  it('lists the agents, once, with the fields that their owner gave them: a type of every realm, not static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === agentsConfigType)
    ).toHaveLength(1);
    expect(agentsConfigType).toEqual({
      key: 'agents',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 360,
      importOrder: 1360,
      pull: pullAgentsConfig,
      push: pushAgentsConfig,
      secrets: 'replace',
    });
  });

  it('lists the OAuth2 clients, once, with the fields that their owner gave them: a type of every realm, not static, after the agents, and unbounded', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === oauth2ClientsConfigType)
    ).toHaveLength(1);
    expect(oauth2ClientsConfigType).toEqual({
      key: 'oauth-clients',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 365,
      importOrder: 1365,
      pull: pullOAuth2ClientsConfig,
      push: pushOAuth2ClientsConfig,
      volume: 'unbounded',
      secrets: 'replace',
    });
  });

  it('lists the AI agents, once, with the fields that their owner gave them: a type of every realm, not static, after the applications, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === aiAgentsConfigType)
    ).toHaveLength(1);
    expect(aiAgentsConfigType).toEqual({
      key: 'aiagents',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 395,
      importOrder: 1395,
      pull: pullAiAgentsConfig,
      push: pushAiAgentsConfig,
      secrets: 'replace',
    });
  });

  it('lists the custom nodes, once, with the fields that their owner gave them: a global type, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === customNodesConfigType)
    ).toHaveLength(1);
    expect(customNodesConfigType).toEqual({
      key: 'custom-nodes',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 80,
      importOrder: 90,
      pull: pullCustomNodesConfig,
      push: pushCustomNodesConfig,
      secrets: 'replace',
    });
  });

  it('lists the email templates, once, with the fields that their owner gave them: a global type, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === emailTemplatesConfigType)
    ).toHaveLength(1);
    expect(emailTemplatesConfigType).toEqual({
      key: 'email-templates',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 100,
      importOrder: 110,
      pull: pullEmailTemplatesConfig,
      push: pushEmailTemplatesConfig,
      secrets: 'none',
    });
  });

  it('lists the endpoints, once, with the fields that their owner gave them: a global type, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === endpointsConfigType)
    ).toHaveLength(1);
    expect(endpointsConfigType).toEqual({
      key: 'endpoints',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 110,
      importOrder: 120,
      pull: pullEndpointsConfig,
      push: pushEndpointsConfig,
      secrets: 'replace',
    });
  });

  it('lists the schedules, once, with the fields that their owner gave them: a global type, static, and no volume', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === schedulesConfigType)
    ).toHaveLength(1);
    expect(schedulesConfigType).toEqual({
      key: 'schedules',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 220,
      importOrder: 200,
      pull: pullSchedulesConfig,
      push: pushSchedulesConfig,
      secrets: 'replace',
    });
  });

  it('lists the connector definitions, once, with the fields that their owner gave them: a global type, static, bounded, and before the mappings in a push', () => {
    expect(
      ConfigTypeRegistry.filter(
        (type) => type === connectorDefinitionsConfigType
      )
    ).toHaveLength(1);
    expect(connectorDefinitionsConfigType).toEqual({
      key: 'connector-definitions',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 350,
      importOrder: 40,
      volume: 'bounded',
      pull: pullConnectorDefinitionsConfig,
      push: pushConnectorDefinitionsConfig,
      secrets: 'replace',
    });
  });

  it('lists the scripts, once, with the fields that their owner gave them: a type of every realm, static, bounded, on every deployment, after the schedules in a pull and after the secret mappings in a push', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === scriptsConfigType)
    ).toHaveLength(1);
    expect(scriptsConfigType).toEqual({
      key: 'scripts',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 230,
      importOrder: 250,
      volume: 'bounded',
      pull: pullScriptsConfig,
      push: pushScriptsConfig,
      secrets: 'replace',
    });
  });

  it('lists the remote proxies, once, with the fields that their owner gave them: a global type, static, bounded, and Cloud only', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === remoteProxiesConfigType)
    ).toHaveLength(1);
    expect(remoteProxiesConfigType).toEqual({
      key: 'remote-proxies',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud'],
      exportOrder: 200,
      importOrder: 180,
      volume: 'bounded',
      pull: pullRemoteProxiesConfig,
      push: pushRemoteProxiesConfig,
      secrets: 'replace',
    });
  });

  it('lists the secrets, once, with the fields that their owner gave them: a global type, dynamic, bounded, and Cloud only, after the scripts', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === secretsConfigType)
    ).toHaveLength(1);
    expect(secretsConfigType).toEqual({
      key: 'secrets',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud'],
      exportOrder: 240,
      importOrder: 1240,
      volume: 'bounded',
      pull: pullSecretsConfig,
      push: pushSecretsConfig,
      secrets: 'none',
    });
    expect(secretsConfigType.exportOrder).toBeGreaterThan(
      scriptsConfigType.exportOrder
    );
    // a dynamic type is imported after every static one, at 1000 plus its place in an export
    expect(secretsConfigType.importOrder).toBe(
      1000 + secretsConfigType.exportOrder
    );
  });

  it('lists the variables, once, with the fields that their owner gave them: a global type, dynamic, bounded, and Cloud only, after the UI configuration', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === variablesConfigType)
    ).toHaveLength(1);
    expect(variablesConfigType).toEqual({
      key: 'variables',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud'],
      exportOrder: 310,
      importOrder: 1310,
      volume: 'bounded',
      pull: pullVariablesConfig,
      push: pushVariablesConfig,
      secrets: 'none',
    });
    expect(variablesConfigType.exportOrder).toBeGreaterThan(
      uiConfigType.exportOrder
    );
    // a dynamic type is imported after every static one, at 1000 plus its place in an export
    expect(variablesConfigType.importOrder).toBe(
      1000 + variablesConfigType.exportOrder
    );
  });

  it('lists the service objects, once, with the fields that their owner gave them: a global type, dynamic, bounded, on Cloud and ForgeOps, whose pull needs a selection', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === serviceObjectsConfigType)
    ).toHaveLength(1);
    expect(serviceObjectsConfigType).toEqual({
      key: 'service-objects',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 260,
      importOrder: 1260,
      volume: 'bounded',
      needsInput: true,
      pull: pullServiceObjectsConfig,
      push: pushServiceObjectsConfig,
      secrets: 'replace',
    });
    // a dynamic type is imported after every static one, at 1000 plus its place in an export
    expect(serviceObjectsConfigType.importOrder).toBe(
      1000 + serviceObjectsConfigType.exportOrder
    );
  });

  it('lists the telemetry exporters, once, with the fields that their owner gave them: a global type, dynamic, bounded, and Cloud only', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === telemetryConfigType)
    ).toHaveLength(1);
    expect(telemetryConfigType).toEqual({
      key: 'telemetry',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud'],
      exportOrder: 400,
      importOrder: 1400,
      volume: 'bounded',
      pull: pullTelemetryConfig,
      push: pushTelemetryConfig,
      secrets: 'replace',
    });
    // a dynamic type is imported after every static one, at 1000 plus its place in an export
    expect(telemetryConfigType.importOrder).toBe(
      1000 + telemetryConfigType.exportOrder
    );
  });

  it('lists the SAML2 providers, once, with the fields that their owner gave them: a type of every realm, dynamic, on every deployment, after the connector mappings in a pull', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === saml2ProvidersConfigType)
    ).toHaveLength(1);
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

  it('pushes the SAML2 providers before the circles of trust, which take only members that are providers of the realm', () => {
    const keys = [...ConfigTypeRegistry]
      .sort((a, b) => a.importOrder - b.importOrder)
      .map(({ key }) => key);

    expect(keys.indexOf('saml-providers')).toBeGreaterThan(-1);
    expect(keys.indexOf('saml-providers')).toBeLessThan(
      keys.indexOf('saml-circles-of-trust')
    );
  });

  it('lists the IGA workflows, once, with the fields that their owner gave them: a global type, dynamic, bounded, and Cloud only, last', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === igaWorkflowsConfigType)
    ).toHaveLength(1);
    expect(igaWorkflowsConfigType).toEqual({
      key: 'iga-workflows',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud'],
      exportOrder: 410,
      importOrder: 1410,
      volume: 'bounded',
      pull: pullIgaWorkflowsConfig,
      push: pushIgaWorkflowsConfig,
      secrets: 'replace',
    });
    expect(ConfigTypeRegistry.at(-1)).toBe(igaWorkflowsConfigType);
    // no export and no import of its own: the workflows are exported with their dependencies by their own module
    expect(igaWorkflowsConfigType.export).toBeUndefined();
    expect(igaWorkflowsConfigType.import).toBeUndefined();
  });

  it('lists the circles of trust, once, with the fields that their owner gave them: a type of every realm, dynamic, on every deployment, after the connector mappings in a pull', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === circlesOfTrustConfigType)
    ).toHaveLength(1);
    expect(circlesOfTrustConfigType).toEqual({
      key: 'saml-circles-of-trust',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 385,
      importOrder: 1385,
      pull: pullCirclesOfTrustConfig,
      push: pushCirclesOfTrustConfig,
      secrets: 'none',
    });
  });

  it('lists the authorization policies, once, with the fields that their owner gave them: a type of every realm, dynamic, bounded, on every deployment, after the authentication settings in a pull', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === policySetsConfigType)
    ).toHaveLength(1);
    expect(policySetsConfigType).toEqual({
      key: 'authz-policies',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops', 'classic'],
      exportOrder: 40,
      importOrder: 1040,
      volume: 'bounded',
      pull: pullPolicySetsConfig,
      push: pushPolicySetsConfig,
      secrets: 'none',
    });
    // a dynamic type is imported after every static one, at 1000 plus its place in an export
    expect(policySetsConfigType.importOrder).toBe(
      1000 + policySetsConfigType.exportOrder
    );
    // no export and no import of its own: the full export of a realm holds the three sorts of object
    expect(policySetsConfigType.export).toBeUndefined();
    expect(policySetsConfigType.import).toBeUndefined();
  });

  it('lists the connector mappings, once, with the fields that their owner gave them: a global type, static, bounded, after the connector definitions in a push', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type === connectorMappingsConfigType)
    ).toHaveLength(1);
    expect(connectorMappingsConfigType).toEqual({
      key: 'connector-mappings',
      scope: 'global',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 370,
      importOrder: 50,
      volume: 'bounded',
      pull: pullConnectorMappingsConfig,
      push: pushConnectorMappingsConfig,
      secrets: 'replace',
    });
    expect(connectorMappingsConfigType.importOrder).toBeGreaterThan(
      connectorDefinitionsConfigType.importOrder
    );
  });

  it('lists the types in the order of a pull, with the order numbers of the lists of the command line: the access and audit configurations, the authentication settings, the authorization policies, the e-mail provider, IDM authentication, KBA, locales and UI configurations, the managed objects, the cookie domains, the CORS configuration, the content security policies, the custom nodes, the e-mail templates, the endpoints, the internal roles, the journeys, the organization privileges, the password policy, the remote proxies, the connector servers, the schedules, the scripts, the secrets, the secret mappings, the service objects, the services, the terms and conditions, the themes, the variables, the CIMD profiles, the trusted JWT issuers, the software publishers, the connector definitions, the agents, the OAuth2 clients, the connector mappings, the SAML2 providers, the circles of trust, the applications, the AI agents, the telemetry exporters and the IGA workflows', () => {
    expect(
      ConfigTypeRegistry.map((type) => [
        type.key,
        type.exportOrder,
        type.importOrder,
      ])
    ).toEqual([
      ['access-config', 10, 10],
      ['audit', 20, 20],
      ['authn', 30, 260],
      ['authz-policies', 40, 1040],
      ['cookie-domains', 50, 60],
      ['cors', 60, 70],
      ['csp', 70, 80],
      ['custom-nodes', 80, 90],
      ['email-provider', 90, 100],
      ['email-templates', 100, 110],
      ['endpoints', 110, 120],
      ['idm-authentication', 115, 125],
      ['internal-roles', 120, 1120],
      ['journeys', 130, 280],
      ['kba', 140, 130],
      ['locales', 150, 140],
      ['managed-objects', 160, 150],
      ['org-privileges', 170, 160],
      ['password-policy', 180, 170],
      ['remote-proxies', 200, 180],
      ['connector-servers', 210, 190],
      ['schedules', 220, 200],
      ['scripts', 230, 250],
      ['secrets', 240, 1240],
      ['secret-mappings', 250, 240],
      ['service-objects', 260, 1260],
      ['services', 270, 270],
      ['terms-and-conditions', 280, 210],
      ['themes', 290, 220],
      ['ui-config', 300, 230],
      ['variables', 310, 1310],
      ['oauth-cimd-profiles', 320, 1320],
      ['oauth-issuers', 330, 1330],
      ['oauth-software-publishers', 340, 1340],
      ['connector-definitions', 350, 40],
      ['agents', 360, 1360],
      ['oauth-clients', 365, 1365],
      ['connector-mappings', 370, 50],
      ['saml-providers', 380, 1380],
      ['saml-circles-of-trust', 385, 1385],
      ['applications', 390, 1390],
      ['aiagents', 395, 1395],
      ['telemetry', 400, 1400],
      ['iga-workflows', 410, 1410],
    ]);
  });

  it('lists every pull and push function that a module of src/ops exports', () => {
    const sources = opsSources();

    expect(unlistedPullAndPush(sources, ConfigTypeRegistry)).toEqual([]);
  });

  it('reads the real sources: it sees the modules and what they export', () => {
    const sources = opsSources();
    const files = Object.keys(sources);
    const names = Object.values(sources).flatMap(exportedNames);

    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('ConfigTypeRegistry.ts');
    expect(files.some((file) => file.startsWith('internal/'))).toBe(true);
    // the scan finds functions and constants, so a name that starts with pull would be found as well
    expect(names).toContain('ConfigTypeRegistry');
    expect(
      names.filter((name) => /^read[A-Z]/.test(name)).length
    ).toBeGreaterThan(100);
    // the scan finds the functions of the types that the module owns
    expect(names).toEqual(
      expect.arrayContaining([
        'pullKbaConfig',
        'pushKbaConfig',
        'pullLocalesConfig',
        'pushLocalesConfig',
        'pullAccessConfig',
        'pushAccessConfig',
        'pullAuditConfig',
        'pushAuditConfig',
        'pullEmailProviderConfig',
        'pushEmailProviderConfig',
        'pullUiConfig',
        'pushUiConfig',
        'pullConnectorServersConfig',
        'pushConnectorServersConfig',
        'pullIdmAuthenticationConfig',
        'pushIdmAuthenticationConfig',
        'pullCookieDomainsConfig',
        'pushCookieDomainsConfig',
        'pullVariablesConfig',
        'pushVariablesConfig',
        'pullTelemetryConfig',
        'pushTelemetryConfig',
        'pullIgaWorkflowsConfig',
        'pushIgaWorkflowsConfig',
        'pullCspConfig',
        'pushCspConfig',
        'pullTermsAndConditionsConfig',
        'pushTermsAndConditionsConfig',
        'pullInternalRolesConfig',
        'pushInternalRolesConfig',
        'pullCimdProfilesConfig',
        'pushCimdProfilesConfig',
        'pullTrustedJwtIssuersConfig',
        'pushTrustedJwtIssuersConfig',
        'pullSoftwarePublishersConfig',
        'pushSoftwarePublishersConfig',
        'pullAgentsConfig',
        'pushAgentsConfig',
        'pullOAuth2ClientsConfig',
        'pushOAuth2ClientsConfig',
        'pullAiAgentsConfig',
        'pushAiAgentsConfig',
        'pullSecretMappingsConfig',
        'pushSecretMappingsConfig',
        'pullOrgPrivilegesConfig',
        'pushOrgPrivilegesConfig',
        'pullPasswordPolicyConfig',
        'pushPasswordPolicyConfig',
        'pullAuthenticationSettingsConfig',
        'pushAuthenticationSettingsConfig',
        'pullConnectorDefinitionsConfig',
        'pushConnectorDefinitionsConfig',
        'pullRemoteProxiesConfig',
        'pushRemoteProxiesConfig',
        'pullConnectorMappingsConfig',
        'pushConnectorMappingsConfig',
        'pullPolicySetsConfig',
        'pushPolicySetsConfig',
        'pullServiceObjectsConfig',
        'pushServiceObjectsConfig',
      ])
    );
  });

  it('fails for a module that exports a pull function that no descriptor names', () => {
    const sources = {
      'ToyOps.ts': 'export async function pullToys() { return []; }\n',
    };

    expect(unlistedPullAndPush(sources, [])).toEqual([
      { file: 'ToyOps.ts', name: 'pullToys' },
    ]);
  });

  it('passes when a descriptor names the pull function', () => {
    const sources = {
      'ToyOps.ts': 'export async function pullToys() { return []; }\n',
    };

    expect(unlistedPullAndPush(sources, [toy({ pull: pullToys })])).toEqual([]);
  });

  it('checks push as well as pull', () => {
    const sources = {
      'ToyOps.ts': [
        'export async function pullToys() { return []; }',
        'export async function pushToys() { return []; }',
      ].join('\n'),
    };

    expect(unlistedPullAndPush(sources, [])).toEqual([
      { file: 'ToyOps.ts', name: 'pullToys' },
      { file: 'ToyOps.ts', name: 'pushToys' },
    ]);
    // a descriptor that lists the pull leaves the push unlisted, and the other way round
    expect(unlistedPullAndPush(sources, [toy({ pull: pullToys })])).toEqual([
      { file: 'ToyOps.ts', name: 'pushToys' },
    ]);
    expect(unlistedPullAndPush(sources, [toy({ push: pushToys })])).toEqual([
      { file: 'ToyOps.ts', name: 'pullToys' },
    ]);
    expect(
      unlistedPullAndPush(sources, [toy({ pull: pullToys, push: pushToys })])
    ).toEqual([]);
  });

  it('is satisfied by a descriptor of another type only for the name it holds', () => {
    const sources = {
      'ToyOps.ts': 'export async function pullToys() { return []; }\n',
    };

    expect(
      unlistedPullAndPush(sources, [toy({ key: 'other', pull: pullOther })])
    ).toEqual([{ file: 'ToyOps.ts', name: 'pullToys' }]);
  });

  it.each([
    ['a function', 'export async function pullToys() {}', ['pullToys']],
    ['a constant', 'export const pushToys = async () => {};', ['pushToys']],
    [
      'a list of exports',
      'async function a() {}\nexport { a as pullToys };',
      ['pullToys'],
    ],
    [
      'two constants of one statement',
      'export const pullA = 1, pushB = 2;',
      ['pullA', 'pushB'],
    ],
    [
      'a re-export',
      "export { pullToys, other as pushToys } from './Elsewhere';",
      ['pullToys', 'pushToys'],
    ],
  ])(
    'finds the pull and push functions that %s exports',
    (_what, source, names) => {
      expect(exportedNames(source).filter((n) => PULL_OR_PUSH.test(n))).toEqual(
        names
      );
    }
  );

  it.each([
    ['a function that is not exported', 'async function pullToys() {}'],
    ['a name that goes on in lower case', 'export function pulled() {}'],
    [
      'a name with lower case after the verb',
      'export function pullrequest() {}',
    ],
    ['the bare verb', 'export function pull() {}\nexport function push() {}'],
    ['a name that has the verb inside', 'export function importPush() {}'],
    ['a type', 'export type pullToys = string;\nexport interface PushToys {}'],
    ['a type only export', "export type { pullToys } from './Elsewhere';"],
    ['a method of an object', 'export const api = { pullToys() {} };'],
  ])('does not take %s for a pull or push function', (_what, source) => {
    expect(exportedNames(source).filter((n) => PULL_OR_PUSH.test(n))).toEqual(
      []
    );
  });
});

describe('the module stays pure', () => {
  const imports = importSpecifiersOf('src/ops/ConfigTypeRegistry.ts');

  it('imports only the owner modules of the types: one of the modules named here, and nothing else', () => {
    // a type that is added with a module of its own adds that module to this list; a sibling that is not an owner (the
    // errors, the engine, the full export) is not on it, so that the registry cannot become a hub that imports the layer
    const OWNER_MODULES = [
      './AgentOps',
      './ApplicationOps',
      './AuthenticationSettingsOps',
      './CirclesOfTrustOps',
      './ConnectorOps',
      './EmailTemplateOps',
      './IdmConfigOps',
      './InternalRoleOps',
      './JourneyOps',
      './ManagedObjectOps',
      './ManagedObjectSchemaOps',
      './MappingOps',
      './NodeOps',
      './OAuth2CIMDProfileOps',
      './OAuth2ClientOps',
      './OAuth2TrustedJwtIssuerOps',
      './PolicySetOps',
      './RemoteProxyOps',
      './Saml2Ops',
      './ScriptOps',
      './SecretStoreOps',
      './ServiceOps',
      './ThemeOps',
      './cloud/EnvContentSecurityPolicyOps',
      './cloud/EnvCookieDomainsOps',
      './cloud/SecretsOps',
      './cloud/VariablesOps',
      './cloud/TelemetryOps',
      './cloud/iga/IgaWorkflowOps',
    ];
    // and the module that declares what a descriptor is, which holds types only and imports no module of the ops
    const TYPES_MODULE = './OpsTypes';

    expect(imports).toContain('./AgentOps');
    expect(imports).toContain('./ApplicationOps');
    expect(imports).toContain('./AuthenticationSettingsOps');
    expect(imports).toContain('./CirclesOfTrustOps');
    expect(imports).toContain('./ConnectorOps');
    expect(imports).toContain('./EmailTemplateOps');
    expect(imports).toContain('./IdmConfigOps');
    expect(imports).toContain('./InternalRoleOps');
    expect(imports).toContain('./JourneyOps');
    expect(imports).toContain('./ManagedObjectOps');
    expect(imports).toContain('./ManagedObjectSchemaOps');
    expect(imports).toContain('./MappingOps');
    expect(imports).toContain('./NodeOps');
    expect(imports).toContain('./OAuth2CIMDProfileOps');
    expect(imports).toContain('./OAuth2ClientOps');
    expect(imports).toContain('./OAuth2TrustedJwtIssuerOps');
    expect(imports).toContain('./PolicySetOps');
    expect(imports).toContain('./RemoteProxyOps');
    expect(imports).toContain('./Saml2Ops');
    expect(imports).toContain('./ScriptOps');
    expect(imports).toContain('./SecretStoreOps');
    expect(imports).toContain('./ServiceOps');
    expect(imports).toContain('./ThemeOps');
    expect(imports).toContain('./cloud/EnvContentSecurityPolicyOps');
    expect(imports).toContain('./cloud/EnvCookieDomainsOps');
    expect(imports).toContain('./cloud/SecretsOps');
    expect(imports).toContain('./cloud/VariablesOps');
    expect(imports).toContain('./cloud/TelemetryOps');
    expect(imports).toContain('./cloud/iga/IgaWorkflowOps');
    expect(
      imports.filter((s) => !OWNER_MODULES.includes(s) && s !== TYPES_MODULE)
    ).toEqual([]);
  });

  it('reaches no module of the file system, the machine or other processes', () => {
    expect(imports.filter((s) => NODE_IO_MODULES.includes(s))).toEqual([]);
  });
});
