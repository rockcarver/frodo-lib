/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigTypeRegistry.secrets
 *
 * What the pull of each configuration type does about secrets (core record 0032): every descriptor says it, none leaves it
 * open (`pending`), a type is declared to hold none only with evidence, and every pull makes its files through the step of the
 * engine that applies the rule. The last
 * two tests read the sources of `src/ops`: they are tripwires for the ordinary ways to write a pull that skips the step, not a
 * proof. They cannot see a file whose content is made in a module outside `src/ops`, or put together under other names.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';

/**
 * The rule of each type, and the evidence that it was declared with. A type is added here in the commit that declares it, with
 * what was checked: a `none` without a check would let a pull write a secret without anyone having looked, and a `replace`
 * without one could change a file that a push needs.
 */
const DECLARED: Readonly<
  Record<string, { rule: 'none' | 'replace'; evidence: string }>
> = {
  secrets: {
    rule: 'none',
    evidence:
      'its pull writes a fixed set of members (`_id`, `description`, `encoding`, `useInPlaceholders`, the number and the status of each version) and a variable for every value: `cloud/SecretsOps.secretsFileSet.unit.test.ts`, never holds a value',
  },
  variables: {
    rule: 'none',
    evidence:
      'its pull writes a fixed set of members (`_id`, `description`, `expressionType`) and a variable for the value: `cloud/VariablesOps.variablesFileSet.unit.test.ts`, a file holds no value',
  },
  'email-templates': {
    rule: 'none',
    evidence:
      'a template with made-up values in its members was read on a development tenant on 2026-12-26, and every value came back as set',
  },
  locales: {
    rule: 'none',
    evidence:
      'a translation with made-up values was read on a development tenant on 2026-12-26 and every value came back as set; the one secret-like name is the label `login.overrides.Password`',
  },
  'internal-roles': {
    rule: 'none',
    evidence:
      'a role with made-up values was read on a development tenant on 2026-12-26, and every value came back as set',
  },
  'saml-circles-of-trust': {
    rule: 'none',
    evidence:
      'a circle of trust with a made-up value was read on a development tenant on 2026-12-26 and it came back as set; the schema has no password property',
  },
  cors: {
    rule: 'none',
    evidence:
      'a configuration with made-up values was read on a development tenant on 2026-12-26 and every value came back as set; the schema has no password property (`allowCredentials` is a flag)',
  },
  'authz-policies': {
    rule: 'none',
    evidence:
      'a resource type, a policy set and a policy with made-up values were read on a development tenant on 2026-12-26, and every value came back as set',
  },
  themes: {
    rule: 'none',
    evidence:
      'a theme with made-up values was read on a development tenant on 2026-12-26 and every value came back as set; the one secret-like name is the flag `accountSecurity.subsections.password`',
  },
  'secret-mappings': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: `secretId` and `aliases` are names, and the schema has no password property',
  },
  'access-config': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: no member has a secret name; `customAuthz` is script text that a person types, written as it is',
  },
  'ui-config': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: the secret-like names are the flag `passwordReset` and the link `passwordResetLink`',
  },
  kba: {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: no member has a secret name',
  },
  'terms-and-conditions': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: no member has a secret name',
  },
  'password-policy': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: the members are settings of the password policy only',
  },
  'org-privileges': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: no member has a secret name',
  },
  csp: {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: no member has a secret name',
  },
  'cookie-domains': {
    rule: 'none',
    evidence:
      'read on a development tenant on 2026-12-26: no member has a secret name',
  },
  authn: {
    rule: 'replace',
    evidence:
      'the one secret of the settings is the shared secret, which the file holds as a reference or a variable (`AuthenticationSettingsOps.settingsFileSet.unit.test.ts`); the recorded answers of a tenant change no file',
  },
  'email-provider': {
    rule: 'replace',
    evidence:
      'the recorded answers and the test exports change no file; a password in the clear gets a variable and an encrypted one stays (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  audit: {
    rule: 'replace',
    evidence:
      'the recorded answers and the test exports change no file; a token or a password of an event handler gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'custom-nodes': {
    rule: 'replace',
    evidence:
      'the definitions of properties stay and a default of a secret one gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`); in the recorded answers that is the default of a `signingkey` property, and nothing else changes',
  },
  scripts: {
    rule: 'replace',
    evidence:
      'a script holds no member for a secret; one whose text holds a private key or an address with a password gets no file, and no script of the recorded answers or the test exports does (`ConfigTypeRegistry.secretSteps.unit.test.ts`)',
  },
  agents: {
    rule: 'replace',
    evidence:
      'the password of an agent is `userpassword`, which the recorded answers hold as `null`; a value in the clear gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`), and a private key set keeps its variable of its own',
  },
  'oauth-clients': {
    rule: 'replace',
    evidence:
      'the secret of a client is `userpassword`, which the recorded answers hold as `null`; a confidential client that may use its secret gets the variable `APP_<REALM>_<NAME>_CLIENT_SECRET` (`OAuth2ClientOps.oauth2ClientsFileSet.unit.test.ts`), and a private key set keeps its variable of its own',
  },
  schedules: {
    rule: 'replace',
    evidence:
      'the recorded answers and the test exports change no file; a secret in the globals of a schedule gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  endpoints: {
    rule: 'replace',
    evidence:
      'the recorded answers and the test exports change no file; a secret member of an endpoint gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'iga-workflows': {
    rule: 'replace',
    evidence:
      'the recorded answers and the test exports change no file; a header or a secret of a step gets a variable, and a secret in a script refuses the workflow (`ConfigTypeRegistry.secretSteps.unit.test.ts`)',
  },
  'managed-objects': {
    rule: 'replace',
    evidence:
      'the recorded answers, the test exports and the schemas of a tenant in them change no file: the definitions of password properties and the key of an encryption stay (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'connector-mappings': {
    rule: 'replace',
    evidence:
      'the recorded answers and the test exports change no file; the default of a password that a mapping gives gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'connector-definitions': {
    rule: 'replace',
    evidence:
      'the references of the connector pull stay as they were; the rule finds nothing else in the recorded answers and the test exports, and a secret that the references do not cover gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'remote-proxies': {
    rule: 'replace',
    evidence:
      'the references of the proxy pull stay as they were; the rule finds nothing else in the recorded answers, and a secret that the references do not cover gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'saml-providers': {
    rule: 'replace',
    evidence:
      'the references of the provider pull stay as they were; the rule finds nothing else in the recorded answers and the test exports, and a secret that the references do not cover gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'service-objects': {
    rule: 'replace',
    evidence:
      'data of the tenant: a secret of an object gets a variable and an encrypted value refuses it (`ManagedObjectOps.serviceObjectsFileSet.unit.test.ts`); the recorded answers change no file',
  },
  'connector-servers': {
    rule: 'replace',
    evidence:
      'the recorded answers change no file; the key of a remote connector server and any other secret get variables (`IdmConfigOps.clearSecrets.unit.test.ts`, `IdmConfigOps.connectorServersFileSet.unit.test.ts`)',
  },
  'idm-authentication': {
    rule: 'replace',
    evidence:
      'the recorded answers change no file: the stock reference of ForgeOps stays; a secret gets a variable (`IdmConfigOps.clearSecrets.unit.test.ts`)',
  },
  telemetry: {
    rule: 'replace',
    evidence:
      'the value of every header has a placeholder of its own; a token, a password or an endpoint with a user name gets a variable and the recorded answers change no file (`cloud/TelemetryOps.telemetryFileSet.unit.test.ts`)',
  },
  'oauth-issuers': {
    rule: 'replace',
    evidence:
      'a key set with private material keeps its variable of its own; the recorded answers change no file, and a secret elsewhere gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'oauth-software-publishers': {
    rule: 'replace',
    evidence:
      'a key set with private material keeps its variable of its own; the recorded answers change no file, and a secret elsewhere gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  'oauth-cimd-profiles': {
    rule: 'replace',
    evidence:
      'a key set with private material keeps its variable of its own; the recorded answers change no file, and a secret elsewhere gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  aiagents: {
    rule: 'replace',
    evidence:
      'a key set with private material keeps its variable of its own; the recorded answers change no file, and a secret elsewhere gets a variable (`ConfigTypeRegistry.secretRoundTrips.unit.test.ts`)',
  },
  applications: {
    rule: 'replace',
    evidence:
      'the client has variables of its own for its secret and its key set; the recorded answers and the test exports change no file (the `key` of the single sign-on of a SAML application is an id), and a secret of the record or of the client gets a variable (`ApplicationOps.applicationsPush.unit.test.ts`)',
  },
  journeys: {
    rule: 'replace',
    evidence:
      'the node schemas of a development tenant were read on 2026-12-26 and made-up values set on nodes: the members that come back in the clear and those marked as passwords are in the lists, and the labels and purposes of secrets are not (`utils/secrets/NodeAndServiceSecrets.unit.test.ts`)',
  },
  services: {
    rule: 'replace',
    evidence:
      'the schemas of the services of a development tenant were read on 2026-12-26 and every property that is marked as a password is in the lists (`utils/secrets/NodeAndServiceSecrets.unit.test.ts`); the schemas of six service types could not be read',
  },
};

/** The function of the engine that every file of an object goes through, and that applies the rule of its type. */
const STEP = 'fileAndNoticesOfObject';

/**
 * Where `src/ops` makes the content of a file itself, by file: how often it writes an object literal with `path` and `content`,
 * and how often it calls `serializeExportJson`, and why none of them is an object that skips the step.
 */
const OWN_CONTENT: Readonly<Record<string, { count: number; why: string }>> = {
  'ApplicationOps.ts': {
    count: 5,
    why: 'the applications: their record and the files of the objects that other types split',
  },
  'internal/OAuth2ClientFile.ts': {
    count: 1,
    why: 'the file of the OAuth2 client of an application, which has variables of its own for its secret and its key set and then runs the rule',
  },
  'IdmConfigOps.ts': {
    count: 1,
    why: 'the texts of the terms and conditions, which are checked before they are cut out',
  },
  'internal/FileSetEngine.ts': {
    count: 3,
    why: 'the step itself, and the companion texts of a list, which are checked before they are cut out',
  },
  'internal/ObjectFolderEngine.ts': {
    count: 1,
    why: 'the companion texts of a folder for each object, which are checked before they are cut out',
  },
  'cloud/iga/IgaWorkflowOps.ts': {
    count: 1,
    why: 'the script of a step, which is checked before it is cut out',
  },
};

/** The folder `src/ops`. */
const OPS = fileURLToPath(new URL('.', import.meta.url));

/** The files of `src/ops` that are not tests, as their paths from it. */
function sourceFiles(folder = OPS): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts')
      ? [relative(OPS, path).split(sep).join('/')]
      : [];
  });
}

const SOURCES = new Map(
  sourceFiles().map((file) => [
    file,
    ts.createSourceFile(
      file,
      readFileSync(join(OPS, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true
    ),
  ])
);

/** The functions that a file declares, by name. */
function functionsOf(source: ts.SourceFile): Map<string, ts.Node> {
  const functions = new Map<string, ts.Node>();
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      functions.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const { initializer } = declaration;
        if (
          initializer &&
          (ts.isArrowFunction(initializer) ||
            ts.isFunctionExpression(initializer) ||
            ts.isObjectLiteralExpression(initializer))
        ) {
          functions.set(declaration.name.getText(), initializer);
        }
      }
    }
  }
  return functions;
}

/** What a file imports from another file of `src/ops`, by the name that it gives it. */
function importsOf(
  file: string,
  source: ts.SourceFile
): Map<string, { file: string; name: string }> {
  const imports = new Map<string, { file: string; name: string }>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = (statement.moduleSpecifier as ts.StringLiteral).text;
    if (!specifier.startsWith('.')) continue;
    const target = `${relative(OPS, resolve(OPS, dirname(file), specifier))
      .split(sep)
      .join('/')}.ts`;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      imports.set(element.name.text, {
        file: target,
        name: (element.propertyName ?? element.name).text,
      });
    }
  }
  return imports;
}

/**
 * Whether what a function does reaches one of the functions that apply the rule, through the functions of `src/ops` that it
 * names. Default: the step of the engine.
 */
function reachesStep(
  file: string,
  name: string,
  steps: string[] = [STEP]
): boolean {
  const seen = new Set<string>();
  const left = [{ file, name }];
  while (left.length > 0) {
    const next = left.pop();
    const key = `${next.file}:${next.name}`;
    const source = SOURCES.get(next.file);
    if (seen.has(key) || !source) continue;
    seen.add(key);
    const functions = functionsOf(source);
    const body = functions.get(next.name);
    if (!body) continue;
    const imports = importsOf(next.file, source);
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        if (functions.has(node.text)) {
          left.push({ file: next.file, name: node.text });
        } else if (imports.has(node.text)) {
          left.push(imports.get(node.text));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(body);
    if (steps.includes(next.name)) return true;
  }
  return false;
}

/** How often a file writes an object literal with `path` and `content`, or calls `serializeExportJson`. */
function contentSitesOf(source: ts.SourceFile): number {
  let sites = 0;
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const names = node.properties.map((property) => property.name?.getText());
      if (names.includes('path') && names.includes('content')) sites += 1;
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.getText() === 'serializeExportJson'
    ) {
      sites += 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

describe('the secrets of the configuration types', () => {
  test('no type leaves open what its pull does about secrets', () => {
    expect(
      ConfigTypeRegistry.filter((type) => type.secrets === 'pending').map(
        (type) => type.key
      )
    ).toEqual([]);
  });

  test('every type says what its pull does about secrets, and each is listed with its evidence', () => {
    expect(
      Object.fromEntries(
        ConfigTypeRegistry.map((type) => [type.key, type.secrets])
      )
    ).toEqual(
      Object.fromEntries(
        Object.entries(DECLARED).map(([key, { rule }]) => [key, rule])
      )
    );
  });

  test('no export and no import runs the rule: what a classic export writes and what an import takes are not touched by it', () => {
    const rule = [STEP, 'applySecretRule', 'findPulledSecrets'];
    const classic = [...SOURCES].flatMap(([file, source]) =>
      [...functionsOf(source).keys()]
        .filter((name) => /^(export|import)[A-Z]/.test(name))
        .map((name) => ({ file, name }))
    );

    const runs = classic
      .filter(({ file, name }) => reachesStep(file, name, rule))
      .map(({ name }) => name);

    expect(classic.length).toBeGreaterThan(100);
    expect(runs).toEqual([]);
  });

  test('every pull makes its files through the step of the engine', () => {
    const skips = ConfigTypeRegistry.filter((type) => {
      const files = [...SOURCES].filter(([, source]) =>
        functionsOf(source).has(type.pull.name)
      );
      return !files.some(([file]) => reachesStep(file, type.pull.name));
    }).map((type) => type.key);

    expect(skips).toEqual([]);
  });

  test('a file whose content is made by hand is one that is listed with its reason', () => {
    const own = Object.fromEntries(
      [...SOURCES]
        .map(([file, source]) => [file, contentSitesOf(source)] as const)
        .filter(([, count]) => count > 0)
    );

    expect(own).toEqual(
      Object.fromEntries(
        Object.entries(OWN_CONTENT).map(([file, { count }]) => [file, count])
      )
    );
  });
});
