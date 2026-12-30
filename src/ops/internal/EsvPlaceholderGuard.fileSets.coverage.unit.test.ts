/**
 * Run tests
 *
 *        npm run test:only -- src/ops/internal/EsvPlaceholderGuard.fileSets.coverage
 *
 * Every push of a file set checks the object that it is about to write for the ESV placeholders that the object names
 * (`assertEsvPlaceholdersInDataBeforeWrite`), and refuses the object, and only it, when the tenant does not hold one of the ESVs.
 * That is only true if no push is added, and no engine is changed, so that an object reaches the tenant without the check. A push
 * writes through `runPerObject`, which is the one place that turns a failure of an object into its outcome, so the check is made
 * inside the `work` function that a push gives it. This test reads the sources and fails for
 *
 * 1. a call of `runPerObject` in a function that the list of the sites does not name, a site on the list that is gone, a `work`
 *    function that does not call the check, one that calls the function that writes before the check, or one whose check is not in a
 *    `try` whose `catch` calls `withoutRequest` (the error of a failed read of the ESVs holds the request, with the bearer token);
 * 2. an exported function `push<Name>Config` of `src/ops` that reaches no engine of the pushes and no listed site, by a call in
 *    its own body or in the body of a function of the same file that it calls, and the list of the pushes that differs from what
 *    the sources have (a push that is added, or moved to another engine, is a decision that the list shows);
 * 3. a file that calls the check without importing it from `EsvPlaceholderPrecondition` under its own name;
 * 4. a call of the writers of an IDM config entity (`putConfigEntity`, `patchConfigEntity` of `api/IdmConfigApi`) in a function that
 *    the inventory does not name, a writer that is taken as a value (so that the walk cannot see the call), and a re-export of the
 *    module. The inventory says for every site whether it is a write that a push reaches (which the engines and the explicit sites above
 *    check, and which the import paths reach as well), a write that only a push reaches (`push`: the write of a mapping into the
 *    stored `sync` configuration, and the replacement of that configuration, which the push of the connector mappings checks
 *    itself), an import path that is not guarded on purpose (the import of a configuration, the import of a connector, of a mapping
 *    or of a remote proxy: the record at
 *    https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md
 *    ("an ESV placeholder is written only when the tenant holds that ESV") says that these paths are not covered), or a write that
 *    belongs to no file set.
 *
 * 5. a push (an engine, `pushOrgPrivilegesConfig`, `pushCspConfig`, `pushConnectorMappingsConfig`) whose first statement is not `resetEsvNamesWrittenInFiles`, which
 *    empties the list of the names that files wrote, so that the list is of one push; and a `readFile` of a reader in `src/ops` that
 *    is not followed by `noteEsvNamesWrittenInFile` in the same function and is not listed with the reason (the content goes on to
 *    `parseFileSetText`, which tells the names), so that no text that an object holds is read without its placeholders being told
 *    to the check, which would hide a name that the file typed.
 *
 * It checks that the call is in the function and before the write, not that every path to the write passes it: the tests of the
 * pushes (`FileSetPushes.esvGuard.unit.test.ts`) prove the behaviour of every type. The checker is a pure function of a map of file
 * paths to text and of the lists, so the tests below prove that it reports a gap by giving it files that have one.
 * Unit test: it reads the sources, no network, no recordings.
 */
import ts from 'typescript';
import { productionSourceFiles, sourceText } from '../../test/utils/SourceText';

/** the check, and the modules that it is imported from */
const GUARD = 'assertEsvPlaceholdersInDataBeforeWrite';
const GUARD_MODULE = /(^|\/)EsvPlaceholderPrecondition$/;
/** the five engines of the pushes: what a push calls to read, merge and write its files */
const ENGINES = [
  'mergeAndWriteSingleton',
  'mergeAndWriteList',
  'mergeAndWriteRealmList',
  'mergeAndWriteObjectFolders',
  'mergeAndWriteRealmSingletons',
];
/** the function that every push writes through, and the writers of an IDM config entity */
const PER_OBJECT = 'runPerObject';
/** the call that empties the list of the names that files wrote, which each push makes first, and the one that adds the names of a file to it */
const RESET = 'resetEsvNamesWrittenInFiles';
const NOTE = 'noteEsvNamesWrittenInFile';
/** the call of a reader that gives the text of a file */
const FILE_READ = 'readFile';
const IDM_WRITERS = ['putConfigEntity', 'patchConfigEntity'];
const IDM_WRITER_MODULES = /(^|\/)IdmConfigApi$/;
/** the name of a push: `push<Name>Config`, and `pushJourneys`, which the journeys have without `Config` (their one exception) */
const PUSH_NAME = /^push(?:[A-Z]\w*Config|Journeys)$/;

/** how the inventory of the writers of an IDM config entity labels a site */
const LABELS = [
  'push and legacy import',
  'push',
  'legacy import',
  'no file set',
] as const;

type Lists = {
  /** the functions that call `runPerObject` (`file#function name`) and, for each, the names of the calls that write the object */
  perObjectSites: Record<string, string[]>;
  /** the sites of the writers of an IDM config entity (`file#function name`) and what each one is */
  configWriters: Record<string, string>;
};

type ReadLists = {
  /** the sites that read a file and give the content on to a function that tells the names, with the reason */
  handedOn: Record<string, string>;
  /** the sites that tell the names of the text that they are given, which the sites above rely on */
  tellers: string[];
};

/** the reads of a file in `src/ops` that do not tell the names themselves: each hands the content to a function that does */
const HANDED_ON: ReadLists['handedOn'] = {
  'ops/internal/FileSetEngine.ts#function readFileSetContent':
    'the content is parsed by parseFileSetText, which tells the names: readFileSetJson and the merge of a list parse what it gives',
  'ops/internal/ObjectFolderEngine.ts#method readFile':
    'a reader that watches the JSON that readFileSetJson reads, which parses it with parseFileSetText',
  'ops/IdmConfigOps.ts#method readFile':
    'a reader that keeps the text of the JSON that mergeSingleton reads, which parses it with parseFileSetText',
  'ops/OAuth2ClientOps.ts#method readFile':
    'the reader of one batch of the files of the clients, which hands each text on to the merge of a list, which parses it with parseFileSetText',
  'ops/cloud/SecretsOps.ts#method readFile':
    'a reader that reads each file once for the two goes of a merge of a list, which parses what it gives with parseFileSetText',
  'ops/Saml2Ops.ts#method readFile':
    'a reader that keeps the text of the JSON that readFileSetJson reads, which parses it with parseFileSetText',
  'ops/cloud/iga/IgaWorkflowOps.ts#method readFile':
    'a reader that keeps the text of the JSON that readFileSetJson reads, which parses it with parseFileSetText',
};
const TELLERS: ReadLists['tellers'] = [
  'ops/internal/FileSetEngine.ts#function parseFileSetText',
];

/** the sites where a push writes through `runPerObject`, and what writes in each: the engines, and the fifteen pushes without one */
const PER_OBJECT_SITES: Lists['perObjectSites'] = {
  // an application is several objects, so the push is its own: it asks for the ESVs of everything that it writes for one application
  // before the first write of it, and writes the record and the OAuth2 client itself and every other object with the push of its type
  'ops/ApplicationOps.ts#function pushApplicationsConfig': [
    'pushScriptsConfig',
    'pushConnectorDefinitionsConfig',
    'pushConnectorMappingsConfig',
    'updateOAuth2Client',
    'pushSaml2ProvidersConfig',
    'pushCirclesOfTrustConfig',
    'updateApplication',
    'createApplication',
  ],
  'ops/cloud/EnvContentSecurityPolicyOps.ts#function pushCspConfig': [
    'updateEnforcedContentSecurityPolicy',
    'updateReportOnlyContentSecurityPolicy',
  ],
  'ops/IdmConfigOps.ts#function pushOrgPrivilegesConfig': [
    'importOneConfigEntity',
  ],
  // the managed objects are written one type at a time (a read and a write of the one type, and then the files of a schema), or with one
  // write of the whole configuration, and the push asks for the ESVs of each type, and of each schema file, before it sends them
  'ops/ManagedObjectSchemaOps.ts#function pushManagedObjectsConfig': [
    'importSubConfigEntity',
    'importConfigEntities',
    'updateManagedObjectSchemaProperty',
  ],
  // the replacement of the sync configuration is one request for all the mappings of the file set, so the push asks for the ESVs of
  // each mapping before it sends it, and the other way of the push (a mapping at a time) goes through the engine of the folders
  'ops/MappingOps.ts#function pushConnectorMappingsConfig': ['putConfigEntity'],
  // the themes of a realm are written with one write for all of them, so the push asks for the ESVs of each theme before it sends it
  'ops/ThemeOps.ts#function pushThemesConfig': ['updateThemes'],
  // a service is written with its own write and one for each of its next descendents, after the check of the whole service
  'ops/ServiceOps.ts#function pushServicesConfig': ['putFullService'],
  // the journeys of a realm are written with one call of the import, which orders them by what they need, so the push asks for the
  // ESVs of each journey (its tree, its nodes and its inner nodes) before it makes that call
  'ops/JourneyOps.ts#function pushJourneys': ['importJourneys'],
  // a variable is read and written by `updateVariable`, which sends nothing for a variable that does not differ from the tenant's; the
  // push is its own, so that it checks a file by the members that the file holds itself (the engine of the lists takes an `_id` that
  // only `Object.prototype` holds) before it writes
  'ops/cloud/VariablesOps.ts#function pushVariablesConfig': ['updateVariable'],
  // a secret is created, and each of its versions written, with the functions of the module, and only a secret that is created
  // sends a text that can name an ESV (its description), so the push is its own
  'ops/cloud/SecretsOps.ts#function pushSecretsConfig': [
    'deleteSelectedVersions',
    'writeSecretVersions',
  ],
  // an exporter of telemetry has an `id` and not an `_id`, so the push is its own, and asks for the ESVs of each exporter before
  // it writes it
  'ops/cloud/TelemetryOps.ts#function pushTelemetryConfig': ['updateTelemetry'],
  // the authorization policies are three sorts of object, which the push writes in three steps of each realm, each object with
  // the function that imports one object of its sort, so the push is its own
  'ops/PolicySetOps.ts#function pushPolicySetsConfig': [
    'importResourceType',
    'importPolicySet',
    'importPolicy',
  ],
  // a provider is written with the import of one provider, with the `_id` of its entity id: the push has its own loop
  'ops/Saml2Ops.ts#function pushSaml2ProvidersConfig': ['importSaml2Providers'],
  // a workflow is published or saved as a draft with `updateWorkflow`, so the push is its own, and asks for the ESVs of each
  // workflow, with its scripts, before it writes it
  'ops/cloud/iga/IgaWorkflowOps.ts#function pushIgaWorkflowsConfig': [
    'updateWorkflow',
  ],
  // the CORS configuration is two parts that go to two places, so the push asks for the ESVs of each part before it sends it: the
  // IDM configuration with one write, the service with its own write and one for each of its configurations
  'ops/ServiceOps.ts#function pushCorsConfig': [
    'importConfigEntities',
    'putFullService',
  ],
  'ops/internal/FileSetEngine.ts#function mergeAndWriteList': ['write'],
  'ops/internal/FileSetEngine.ts#function mergeAndWriteRealmList': ['write'],
  'ops/internal/FileSetEngine.ts#function mergeAndWriteSingleton': ['write'],
  'ops/internal/ObjectFolderEngine.ts#function mergeAndWriteObjectFolders': [
    'write',
  ],
  'ops/internal/RealmSingletonEngine.ts#function mergeAndWriteRealmSingletons':
    ['write'],
};

/**
 * The writers of an IDM config entity in the sources, and what each is. A site is the function that holds the call. A legacy import
 * path is not guarded on purpose (the record says so, and `MIGRATION.md` lists them); a push is guarded where it calls an engine.
 */
const CONFIG_WRITERS: Lists['configWriters'] = {
  'ops/cloud/AdminFederationOps.ts#function importAdminFederationProvider':
    'legacy import',
  'ops/cloud/AdminFederationOps.ts#function importAdminFederationProviders':
    'legacy import',
  'ops/cloud/AdminFederationOps.ts#function importFirstAdminFederationProvider':
    'legacy import',
  'ops/cloud/idmFeature/AIAgentFeatureTenant.ts#function createAIAgentFeatureRepairTenant':
    'no file set',
  'ops/ConnectorOps.ts#function createConnector': 'legacy import',
  // writes back the connector info provider configuration that it read, without one connector server
  'ops/ConnectorOps.ts#function deleteConnectorServer': 'no file set',
  'ops/ConnectorOps.ts#function setConnectorEnabled': 'no file set',
  'ops/ConnectorOps.ts#function updateConnector': 'push and legacy import',
  'ops/EmailTemplateOps.ts#function createEmailTemplate':
    'push and legacy import',
  'ops/EmailTemplateOps.ts#function updateEmailTemplate':
    'push and legacy import',
  'ops/IdmConfigOps.ts#function updateConfigEntity': 'push and legacy import',
  'ops/MappingOps.ts#function deleteMapping': 'no file set',
  'ops/MappingOps.ts#function pushConnectorMappingsConfig': 'push',
  'ops/MappingOps.ts#function updateMapping': 'push and legacy import',
  'ops/MappingOps.ts#function writeLegacyMapping': 'push',
  // the one writer of the legacy mappings of an import, an update and a delete
  'ops/MappingOps.ts#function writeSyncMappings': 'legacy import',
  'ops/RemoteProxyOps.ts#function createRemoteProxy': 'legacy import',
  'ops/RemoteProxyOps.ts#function updateRemoteProxy': 'push and legacy import',
  'ops/ThemeOps.ts#function deleteTheme': 'no file set',
  'ops/ThemeOps.ts#function deleteThemeByName': 'no file set',
  'ops/ThemeOps.ts#function deleteThemes': 'no file set',
  'ops/ThemeOps.ts#function updateTheme': 'no file set',
  'ops/ThemeOps.ts#function updateThemeByName': 'no file set',
  'ops/ThemeOps.ts#function updateThemes': 'push and legacy import',
};

/** the pushes of the sources and the engine that each one reaches (one entry for each push of the registry of the configuration types) */
const PUSHES: Record<string, string[]> = {
  'ops/AgentOps.ts#pushAgentsConfig': ['mergeAndWriteRealmList'],
  'ops/AgentOps.ts#pushAiAgentsConfig': ['mergeAndWriteRealmList'],
  'ops/AgentOps.ts#pushSoftwarePublishersConfig': ['mergeAndWriteRealmList'],
  'ops/OAuth2ClientOps.ts#pushOAuth2ClientsConfig': ['mergeAndWriteRealmList'],
  'ops/ApplicationOps.ts#pushApplicationsConfig': ['runPerObject'],
  'ops/AuthenticationSettingsOps.ts#pushAuthenticationSettingsConfig': [
    'mergeAndWriteRealmSingletons',
  ],
  'ops/CirclesOfTrustOps.ts#pushCirclesOfTrustConfig': [
    'mergeAndWriteRealmList',
  ],
  'ops/cloud/EnvContentSecurityPolicyOps.ts#pushCspConfig': ['runPerObject'],
  'ops/cloud/EnvCookieDomainsOps.ts#pushCookieDomainsConfig': [
    'mergeAndWriteSingleton',
  ],
  'ops/cloud/VariablesOps.ts#pushVariablesConfig': ['runPerObject'],
  'ops/cloud/SecretsOps.ts#pushSecretsConfig': ['runPerObject'],
  'ops/cloud/TelemetryOps.ts#pushTelemetryConfig': ['runPerObject'],
  'ops/cloud/iga/IgaWorkflowOps.ts#pushIgaWorkflowsConfig': ['runPerObject'],
  'ops/ConnectorOps.ts#pushConnectorDefinitionsConfig': ['mergeAndWriteList'],
  'ops/EmailTemplateOps.ts#pushEmailTemplatesConfig': [
    'mergeAndWriteObjectFolders',
  ],
  'ops/IdmConfigOps.ts#pushAccessConfig': ['mergeAndWriteSingleton'],
  'ops/IdmConfigOps.ts#pushAuditConfig': ['mergeAndWriteSingleton'],
  'ops/IdmConfigOps.ts#pushConnectorServersConfig': ['mergeAndWriteSingleton'],
  'ops/IdmConfigOps.ts#pushEmailProviderConfig': ['mergeAndWriteSingleton'],
  'ops/IdmConfigOps.ts#pushEndpointsConfig': ['mergeAndWriteObjectFolders'],
  'ops/IdmConfigOps.ts#pushIdmAuthenticationConfig': ['mergeAndWriteSingleton'],
  'ops/IdmConfigOps.ts#pushKbaConfig': ['mergeAndWriteSingleton'],
  'ops/IdmConfigOps.ts#pushLocalesConfig': ['mergeAndWriteList'],
  'ops/IdmConfigOps.ts#pushOrgPrivilegesConfig': ['runPerObject'],
  'ops/IdmConfigOps.ts#pushPasswordPolicyConfig': [
    'mergeAndWriteRealmSingletons',
  ],
  'ops/IdmConfigOps.ts#pushSchedulesConfig': ['mergeAndWriteObjectFolders'],
  'ops/IdmConfigOps.ts#pushTermsAndConditionsConfig': [
    'mergeAndWriteSingleton',
  ],
  'ops/IdmConfigOps.ts#pushUiConfig': ['mergeAndWriteSingleton'],
  'ops/InternalRoleOps.ts#pushInternalRolesConfig': ['mergeAndWriteList'],
  'ops/JourneyOps.ts#pushJourneys': ['runPerObject'],
  'ops/ManagedObjectOps.ts#pushServiceObjectsConfig': ['mergeAndWriteList'],
  'ops/ManagedObjectSchemaOps.ts#pushManagedObjectsConfig': ['runPerObject'],
  'ops/MappingOps.ts#pushConnectorMappingsConfig': [
    'mergeAndWriteObjectFolders',
    'runPerObject',
  ],
  'ops/NodeOps.ts#pushCustomNodesConfig': ['mergeAndWriteObjectFolders'],
  'ops/OAuth2CIMDProfileOps.ts#pushCimdProfilesConfig': [
    'mergeAndWriteRealmList',
  ],
  'ops/OAuth2TrustedJwtIssuerOps.ts#pushTrustedJwtIssuersConfig': [
    'mergeAndWriteRealmList',
  ],
  'ops/PolicySetOps.ts#pushPolicySetsConfig': ['runPerObject'],
  'ops/RemoteProxyOps.ts#pushRemoteProxiesConfig': ['mergeAndWriteList'],
  'ops/Saml2Ops.ts#pushSaml2ProvidersConfig': ['runPerObject'],
  'ops/ScriptOps.ts#pushScriptsConfig': ['mergeAndWriteRealmList'],
  'ops/SecretStoreOps.ts#pushSecretMappingsConfig': ['mergeAndWriteRealmList'],
  'ops/ServiceOps.ts#pushCorsConfig': ['runPerObject'],
  'ops/ServiceOps.ts#pushServicesConfig': ['runPerObject'],
  'ops/ThemeOps.ts#pushThemesConfig': ['runPerObject'],
};

// --- the checker -----------------------------------------------------------------------------------------------------------

const isFunctionLike = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionDeclaration(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isArrowFunction(node) ||
  ts.isFunctionExpression(node);

/** the name of a call: `f(...)` is `f`, `a.f(...)` is `f` */
function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

/** the label of the named function that holds a node: `function name` or `method name` */
function siteOf(node: ts.Node): string {
  for (let up = node.parent; up; up = up.parent) {
    if (ts.isFunctionDeclaration(up) && up.name) {
      return `function ${up.name.text}`;
    }
    if (ts.isMethodDeclaration(up) && ts.isIdentifier(up.name)) {
      return `method ${up.name.text}`;
    }
  }
  return '<module>';
}

/** the calls in a node of the functions with the given names, with the position where each starts */
function callsIn(
  root: ts.Node,
  names: string[]
): { name: string; call: ts.CallExpression; start: number }[] {
  const found: { name: string; call: ts.CallExpression; start: number }[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name !== undefined && names.includes(name)) {
        found.push({ name, call: node, start: node.getStart() });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/** the function that a property of an object literal holds: `work: async () => {}` or `work() {}` */
function propertyFunction(
  literal: ts.ObjectLiteralExpression,
  name: string
): ts.FunctionLikeDeclaration | undefined {
  for (const property of literal.properties) {
    if (
      !property.name ||
      !ts.isIdentifier(property.name) ||
      property.name.text !== name
    ) {
      continue;
    }
    if (ts.isMethodDeclaration(property)) return property;
    if (
      ts.isPropertyAssignment(property) &&
      (ts.isArrowFunction(property.initializer) ||
        ts.isFunctionExpression(property.initializer))
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

/** the named function or method that holds a node */
function holderOf(
  node: ts.Node
): ts.FunctionDeclaration | ts.MethodDeclaration | undefined {
  for (let up = node.parent; up; up = up.parent) {
    if (ts.isFunctionDeclaration(up) && up.name) return up;
    if (ts.isMethodDeclaration(up) && ts.isIdentifier(up.name)) return up;
  }
  return undefined;
}

/** whether the first statement of a function is the call that empties the list of the names that files wrote */
function startsWithReset(
  holder: ts.FunctionDeclaration | ts.MethodDeclaration | undefined
): boolean {
  const first = holder?.body?.statements[0];
  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isCallExpression(first.expression) &&
    calleeName(first.expression) === RESET
  );
}

/** whether a call is in the `try` block of a `try` inside `within` whose `catch` calls `withoutRequest` */
function keepsTheRequestOut(call: ts.Node, within: ts.Node): boolean {
  for (let up = call.parent; up && up !== within; up = up.parent) {
    if (
      ts.isTryStatement(up) &&
      up.catchClause &&
      call.getStart() >= up.tryBlock.getStart() &&
      call.getEnd() <= up.tryBlock.getEnd() &&
      callsIn(up.catchClause, ['withoutRequest']).length > 0
    ) {
      return true;
    }
  }
  return false;
}

/** whether a file imports a function by its own name from a module that the pattern matches */
function importsByName(sf: ts.SourceFile, modules: RegExp, name: string) {
  return sf.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      modules.test(statement.moduleSpecifier.text) &&
      statement.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) => element.name.text === name && !element.propertyName
      )
  );
}

/** what a file takes from the modules of the writers of an IDM config entity: the local names, by original name */
function importedWriters(sf: ts.SourceFile): Map<string, string> {
  const local = new Map<string, string>();
  for (const statement of sf.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !IDM_WRITER_MODULES.test(statement.moduleSpecifier.text)
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const original = (element.propertyName ?? element.name).text;
        if (IDM_WRITERS.includes(original))
          local.set(element.name.text, original);
      }
    }
  }
  return local;
}

/** the functions that a file declares at its top level, by name: function declarations and constants that hold a function */
function topLevelFunctions(sf: ts.SourceFile): Map<string, ts.Node> {
  const functions = new Map<string, ts.Node>();
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      functions.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer &&
          (ts.isArrowFunction(declaration.initializer) ||
            ts.isFunctionExpression(declaration.initializer))
        ) {
          functions.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  }
  return functions;
}

/** the engines, and `runPerObject`, that a function reaches by a call in its own body or in the body of a function of its file that it calls */
function reached(name: string, functions: Map<string, ts.Node>): string[] {
  const terminals = new Set<string>();
  const seen = new Set<string>();
  const walk = (current: string) => {
    if (seen.has(current)) return;
    seen.add(current);
    const body = functions.get(current);
    if (!body) return;
    for (const { name: called } of callsIn(body, [
      ...ENGINES,
      PER_OBJECT,
      ...functions.keys(),
    ])) {
      if (ENGINES.includes(called) || called === PER_OBJECT) {
        terminals.add(called);
      } else {
        walk(called);
      }
    }
  };
  walk(name);
  return [...terminals].sort();
}

type Report = {
  /** what is wrong, one line each */
  problems: string[];
  /** the functions that call `runPerObject`: `file#function name` */
  perObjectSites: string[];
  /** the pushes that were found, with the engines that each reaches: `file#name` */
  pushes: Record<string, string[]>;
  /** the sites of the writers of an IDM config entity: `file#function name` */
  configWriterSites: string[];
  /** the engines that the sources declare: the exported functions `mergeAndWrite...` of `ops/internal` */
  engines: string[];
};

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

/**
 * Check the files of the library for the pushes of a file set that write without the check of the ESVs.
 * @param {Record<string, string>} files the text of each source file, by its path relative to `src`
 * @param {Lists} lists the sites that are allowed to call `runPerObject` and the inventory of the writers of an IDM config entity
 * @returns {Report} the problems and what was found
 */
function findUnguardedPushes(
  files: Record<string, string>,
  lists: Lists
): Report {
  const problems: string[] = [];
  const perObjectSites: string[] = [];
  const configWriterSites: string[] = [];
  const pushes: Record<string, string[]> = {};
  const engines: string[] = [];

  for (const [file, text] of Object.entries(files)) {
    // a file cannot call what it does not name: the cheap test first
    if (
      !text.includes(PER_OBJECT) &&
      !text.includes(GUARD) &&
      !text.includes('IdmConfigApi') &&
      !/export (async )?function (push\w*Config|mergeAndWrite)/.test(text)
    ) {
      continue;
    }
    const sf = parse(file, text);

    // 1. the sites of runPerObject
    for (const { call } of callsIn(sf, [PER_OBJECT])) {
      const site = `${file}#${siteOf(call)}`;
      perObjectSites.push(site);
      const writers = lists.perObjectSites[site];
      if (!writers) {
        problems.push(
          `${site}: calls ${PER_OBJECT} and is not in the list of the sites`
        );
        continue;
      }
      const argument = call.arguments[0];
      const work =
        argument && ts.isObjectLiteralExpression(argument)
          ? propertyFunction(argument, 'work')
          : undefined;
      if (!work) {
        problems.push(
          `${site}: is not given a work function that the walk can read`
        );
        continue;
      }
      const guards = callsIn(work, [GUARD]);
      if (guards.length === 0) {
        problems.push(`${site}: the work function does not call ${GUARD}`);
        continue;
      }
      const firstGuard = Math.min(...guards.map(({ start }) => start));
      const writes = callsIn(work, writers);
      if (writes.length === 0) {
        problems.push(
          `${site}: the work function calls none of ${writers.join(', ')}, so the list of the sites is out of date`
        );
      }
      for (const { name, start } of writes) {
        if (start < firstGuard) {
          problems.push(`${site}: calls ${name} before ${GUARD}`);
        }
      }
      if (guards.some(({ call: guard }) => !keepsTheRequestOut(guard, work))) {
        problems.push(
          `${site}: the call of ${GUARD} is not in a try whose catch calls withoutRequest`
        );
      }
      // the list of the names that files wrote is of one push: the push empties it before it reads anything
      if (!startsWithReset(holderOf(call))) {
        problems.push(`${site}: does not call ${RESET} as its first statement`);
      }
    }

    // 3. the import of the check
    if (
      !file.endsWith('EsvPlaceholderPrecondition.ts') &&
      callsIn(sf, [GUARD]).length > 0 &&
      !importsByName(sf, GUARD_MODULE, GUARD)
    ) {
      problems.push(
        `${file}: calls ${GUARD} and does not import it from EsvPlaceholderPrecondition under its own name`
      );
    }

    // 2. the pushes, and the engines
    const functions = topLevelFunctions(sf);
    for (const statement of sf.statements) {
      if (
        ts.isFunctionDeclaration(statement) &&
        statement.name &&
        statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
        )
      ) {
        const name = statement.name.text;
        if (
          file.startsWith('ops/internal/') &&
          name.startsWith('mergeAndWrite')
        ) {
          engines.push(name);
        }
        if (file.startsWith('ops/') && PUSH_NAME.test(name)) {
          const route = reached(name, functions);
          pushes[`${file}#${name}`] = route;
          if (route.length === 0) {
            problems.push(
              `${file}#${name}: is a push that reaches no engine of the pushes and calls no ${PER_OBJECT}`
            );
          } else if (
            route.includes(PER_OBJECT) &&
            !lists.perObjectSites[`${file}#function ${name}`]
          ) {
            problems.push(
              `${file}#${name}: calls ${PER_OBJECT} and is not one of the listed sites`
            );
          }
        }
      }
    }

    // 4. the writers of an IDM config entity
    const local = importedWriters(sf);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        if (local.has(node.expression.text)) {
          configWriterSites.push(`${file}#${siteOf(node)}`);
        }
      } else if (
        ts.isIdentifier(node) &&
        local.has(node.text) &&
        !ts.isImportSpecifier(node.parent) &&
        !(ts.isCallExpression(node.parent) && node.parent.expression === node)
      ) {
        problems.push(
          `${file}#${siteOf(node)}: takes ${local.get(node.text)} as a value, so that the walk does not see the call`
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    for (const statement of sf.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        !statement.isTypeOnly &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        IDM_WRITER_MODULES.test(statement.moduleSpecifier.text)
      ) {
        problems.push(
          `${file}: re-exports from the module of the writers of an IDM config entity (${statement.moduleSpecifier.text}), which the walk does not follow`
        );
      }
    }
  }

  const unique = (list: string[]) => [...new Set(list)].sort();
  for (const site of unique(configWriterSites)) {
    if (!lists.configWriters[site]) {
      problems.push(
        `${site}: calls a writer of an IDM config entity and is not in the inventory`
      );
    }
  }
  for (const site of Object.keys(lists.perObjectSites)) {
    if (!perObjectSites.includes(site)) {
      problems.push(
        `${site}: is in the list of the sites and does not call ${PER_OBJECT}`
      );
    }
  }
  return {
    problems: unique(problems),
    perObjectSites: unique(perObjectSites),
    pushes,
    configWriterSites: unique(configWriterSites),
    engines: unique(engines),
  };
}

/**
 * Check the files of `src/ops` for a read of a file through a reader whose text reaches the check of the ESVs without the names
 * that it wrote being told: a `readFile` call that is not followed by `noteEsvNamesWrittenInFile` in the same function and is
 * not listed with the reason.
 * @param {Record<string, string>} files the text of each source file, by its path relative to `src`
 * @param {ReadLists} lists the reads that hand the content on, and the sites that tell the names
 * @returns {{ problems: string[]; reads: string[] }} the problems, and the sites of the reads that were found
 */
function findUntoldReads(
  files: Record<string, string>,
  lists: ReadLists
): { problems: string[]; reads: string[] } {
  const problems: string[] = [];
  const reads: string[] = [];
  const tellingSites: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    if (!file.startsWith('ops/')) continue;
    if (!text.includes(`.${FILE_READ}(`) && !text.includes(NOTE)) continue;
    const sf = parse(file, text);
    for (const { call } of callsIn(sf, [NOTE])) {
      tellingSites.push(`${file}#${siteOf(call)}`);
    }
    for (const { call, start } of callsIn(sf, [FILE_READ])) {
      // a read through a reader is `reader.readFile(path)`: the declaration of a method of that name is not a call
      if (!ts.isPropertyAccessExpression(call.expression)) continue;
      const site = `${file}#${siteOf(call)}`;
      reads.push(site);
      const holder = holderOf(call);
      const told =
        holder !== undefined &&
        callsIn(holder, [NOTE]).some((note) => note.start > start);
      if (!told && !lists.handedOn[site]) {
        problems.push(
          `${site}: reads a file with ${FILE_READ} and is not followed by ${NOTE} in the same function, and is not listed as handing the content on`
        );
      }
      if (told && lists.handedOn[site]) {
        problems.push(
          `${site}: is listed as handing the content on and tells the names itself: take it off the list`
        );
      }
    }
  }
  for (const site of Object.keys(lists.handedOn)) {
    if (!reads.includes(site)) {
      problems.push(
        `${site}: is in the list of the reads and has no ${FILE_READ} call`
      );
    }
  }
  for (const site of lists.tellers) {
    if (!tellingSites.includes(site)) {
      problems.push(
        `${site}: is listed as telling the names and does not call ${NOTE}`
      );
    }
  }
  return {
    problems: [...new Set(problems)].sort(),
    reads: [...new Set(reads)].sort(),
  };
}

/**
 * Whether the option `fromFiles` of the check is required by its type: a property of the type of the parameter with no question
 * mark, and no default in the pattern that takes it apart. A caller that forgets a required option does not compile, which is how
 * a call that gives the data of a file set the names of its placeholders (the default of a forgotten option) cannot be written.
 * Jest does not type check the sources it runs, so this reads them.
 * @param {string} text the text of the module of the check
 * @returns {boolean} true if the option is required
 */
function fromFilesIsRequired(text: string): boolean {
  const sf = parse('ops/internal/EsvPlaceholderPrecondition.ts', text);
  const check = topLevelFunctions(sf).get(GUARD);
  if (!check || !ts.isFunctionDeclaration(check)) return false;
  const parameter = check.parameters[0];
  if (!parameter || !ts.isObjectBindingPattern(parameter.name)) return false;
  const element = parameter.name.elements.find(
    (candidate) =>
      ts.isIdentifier(candidate.name) && candidate.name.text === 'fromFiles'
  );
  const member =
    parameter.type && ts.isTypeLiteralNode(parameter.type)
      ? parameter.type.members.find(
          (candidate) =>
            ts.isPropertySignature(candidate) &&
            ts.isIdentifier(candidate.name) &&
            candidate.name.text === 'fromFiles'
        )
      : undefined;
  return (
    element !== undefined &&
    element.initializer === undefined &&
    member !== undefined &&
    ts.isPropertySignature(member) &&
    member.questionToken === undefined &&
    member.type?.kind === ts.SyntaxKind.BooleanKeyword
  );
}

// --- the sources of the library --------------------------------------------------------------------------------------------

describe('the pushes of a file set, in the sources of the library', () => {
  const files = Object.fromEntries(
    productionSourceFiles().map((file) => [file, sourceText(file)])
  );
  const report = findUnguardedPushes(files, {
    perObjectSites: PER_OBJECT_SITES,
    configWriters: CONFIG_WRITERS,
  });

  test('1: no push writes an object without the check before the write, in a try that keeps the request out, and no site is missing from the lists', () => {
    expect(report.problems).toEqual([]);
  });

  test('2: the sites that write through runPerObject are the twenty that the list names: the five engines and the fifteen pushes without one', () => {
    expect(report.perObjectSites).toEqual(Object.keys(PER_OBJECT_SITES).sort());
  });

  test('3: the pushes are the 44 that the list names, each with the engine that it reaches', () => {
    expect(report.pushes).toEqual(PUSHES);
    expect(Object.keys(report.pushes)).toHaveLength(44);
  });

  test('4: the engines that the sources declare are the five that the walk looks for', () => {
    expect(report.engines).toEqual([...ENGINES].sort());
  });

  test('5: the sites of the writers of an IDM config entity are the ones that the inventory names, each with a label that says what it is', () => {
    expect(report.configWriterSites).toEqual(
      Object.keys(CONFIG_WRITERS).sort()
    );
    for (const label of Object.values(CONFIG_WRITERS)) {
      expect(LABELS).toContain(label);
    }
  });

  test('6: the files that the walk looks for exist in the sources, so that it cannot find nothing for want of a path', () => {
    for (const site of Object.keys(PER_OBJECT_SITES)) {
      expect(Object.keys(files)).toContain(site.split('#')[0]);
    }
    for (const file of [
      'api/IdmConfigApi.ts',
      'ops/internal/EsvPlaceholderPrecondition.ts',
      'ops/ConfigTypeRegistry.ts',
    ]) {
      expect(Object.keys(files)).toContain(file);
    }
    expect(IDM_WRITER_MODULES.test('../api/IdmConfigApi')).toBe(true);
    expect(IDM_WRITER_MODULES.test('../../api/IdmConfigApi')).toBe(true);
    expect(IDM_WRITER_MODULES.test('./IdmConfigApi')).toBe(true);
    expect(GUARD_MODULE.test('./EsvPlaceholderPrecondition')).toBe(true);
    expect(GUARD_MODULE.test('../internal/EsvPlaceholderPrecondition')).toBe(
      true
    );
  });

  test('7: the option fromFiles of the check is required by its type, with no default, so that a caller that forgets it does not compile', () => {
    expect(
      fromFilesIsRequired(files['ops/internal/EsvPlaceholderPrecondition.ts'])
    ).toBe(true);
  });

  const untold = findUntoldReads(files, {
    handedOn: HANDED_ON,
    tellers: TELLERS,
  });

  test('8: every read of a file through a reader in src/ops tells the check which names the file wrote, or hands the content on to a function that does, and the list of those that hand it on is the one that the sources have', () => {
    expect(untold.problems).toEqual([]);
    expect(untold.reads).toEqual(
      [
        ...Object.keys(HANDED_ON),
        'ops/ApplicationOps.ts#function readApplicationFileText',
        'ops/internal/ObjectFolderEngine.ts#function readCompanionText',
        'ops/IdmConfigOps.ts#function textOfTranslation',
      ].sort()
    );
  });
});

// --- the checker, given files that have a gap ------------------------------------------------------------------------------

/** an engine as the sources have it: the check before the write, in a try whose catch keeps the request out */
const ENGINE = `
import { assertEsvPlaceholdersInDataBeforeWrite } from './EsvPlaceholderPrecondition';
import { runPerObject, withoutRequest } from './FileSetEngine';
export async function mergeAndWriteThing({ reads, write, state }) {
  resetEsvNamesWrittenInFiles(state);
  return runPerObject({
    objects: reads,
    work: async ({ object }) => {
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        return await write(object.object);
      } catch (error) {
        throw withoutRequest(error);
      }
    },
  });
}
`;
const ENGINE_SITE = 'ops/internal/Engine.ts#function mergeAndWriteThing';
/** a push that goes through a function of its file to an engine, and one that calls `runPerObject` itself */
const PUSHES_OF_A_TYPE = `
import { mergeAndWriteList } from './internal/FileSetEngine';
export async function pushKbaConfig({ reader, state }) {
  return pushEntity({ reader, state });
}
async function pushEntity(options) {
  return mergeAndWriteList(options);
}
`;
const OWN_PUSH = `
import { assertEsvPlaceholdersInDataBeforeWrite } from './internal/EsvPlaceholderPrecondition';
import { runPerObject, withoutRequest } from './internal/FileSetEngine';
export async function pushOrgConfig({ reads, state }) {
  resetEsvNamesWrittenInFiles(state);
  return runPerObject({
    objects: reads,
    work: async ({ object }) => {
      try {
        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        return await importOne({ object, state });
      } catch (error) {
        throw withoutRequest(error);
      }
    },
  });
}
`;
const OWN_PUSH_SITE = 'ops/Org.ts#function pushOrgConfig';
const LEGACY = `
import { putConfigEntity as _put } from '../api/IdmConfigApi';
export async function importThings({ data, state }) {
  return await _put({ data, state });
}
`;
const FIXTURE_LISTS: Lists = {
  perObjectSites: {
    [ENGINE_SITE]: ['write'],
    [OWN_PUSH_SITE]: ['importOne'],
  },
  configWriters: { 'ops/Legacy.ts#function importThings': 'legacy import' },
};
const GOOD: Record<string, string> = {
  'ops/internal/Engine.ts': ENGINE,
  'ops/Kba.ts': PUSHES_OF_A_TYPE,
  'ops/Org.ts': OWN_PUSH,
  'ops/Legacy.ts': LEGACY,
};
const check = (changed: Record<string, string>) =>
  findUnguardedPushes({ ...GOOD, ...changed }, FIXTURE_LISTS);

describe('the checker, given a gap', () => {
  test('finds no problem in files that are as the sources have them, and finds the pushes, the sites, the engine and the writer', () => {
    const report = check({});
    expect(report.problems).toEqual([]);
    expect(report.perObjectSites).toEqual([OWN_PUSH_SITE, ENGINE_SITE]);
    expect(report.pushes).toEqual({
      'ops/Kba.ts#pushKbaConfig': ['mergeAndWriteList'],
      'ops/Org.ts#pushOrgConfig': ['runPerObject'],
    });
    expect(report.engines).toEqual(['mergeAndWriteThing']);
    expect(report.configWriterSites).toEqual([
      'ops/Legacy.ts#function importThings',
    ]);
  });

  test('finds a push that does not empty the list of the names that files wrote, or that does it after something else', () => {
    const none = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        '  resetEsvNamesWrittenInFiles(state);\n',
        ''
      ),
      'ops/Org.ts': OWN_PUSH.replace(
        '  resetEsvNamesWrittenInFiles(state);\n',
        ''
      ),
    });
    expect(none.problems).toEqual([
      `${OWN_PUSH_SITE}: does not call ${RESET} as its first statement`,
      `${ENGINE_SITE}: does not call ${RESET} as its first statement`,
    ]);
    const late = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        '  resetEsvNamesWrittenInFiles(state);\n',
        '  const first = reads.length;\n  resetEsvNamesWrittenInFiles(state);\n'
      ),
    });
    expect(late.problems).toEqual([
      `${ENGINE_SITE}: does not call ${RESET} as its first statement`,
    ]);
    const another = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        'resetEsvNamesWrittenInFiles(state);',
        'somethingElse(state);'
      ),
    });
    expect(another.problems).toEqual([
      `${ENGINE_SITE}: does not call ${RESET} as its first statement`,
    ]);
  });

  test('finds a work function that does not call the check', () => {
    const report = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        'await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });',
        ''
      ),
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: the work function does not call ${GUARD}`,
    ]);
  });

  test('finds a check that is called after the write', () => {
    const report = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        `        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        return await write(object.object);`,
        `        const done = await write(object.object);
        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        return done;`
      ),
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: calls write before ${GUARD}`,
    ]);
  });

  test('finds a check that is not in a try', () => {
    const report = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        `      try {
        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        return await write(object.object);`,
        `      await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
      try {
        return await write(object.object);`
      ),
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: the call of ${GUARD} is not in a try whose catch calls withoutRequest`,
    ]);
  });

  test('finds a check in a try whose catch does not call withoutRequest', () => {
    const report = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        'throw withoutRequest(error);',
        'throw error;'
      ),
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: the call of ${GUARD} is not in a try whose catch calls withoutRequest`,
    ]);
  });

  test('finds a check that is in the catch block, which does not keep the request out of itself', () => {
    const inCatch = ENGINE.replace(
      `        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        return await write(object.object);
      } catch (error) {
        throw withoutRequest(error);`,
      `        await write(object.object);
      } catch (error) {
        await assertEsvPlaceholdersInDataBeforeWrite({ data: object.object, state });
        throw withoutRequest(error);`
    );
    // the write is before the check, and the check is in the catch block, which does not keep the request out of itself
    expect(check({ 'ops/internal/Engine.ts': inCatch }).problems).toEqual([
      `${ENGINE_SITE}: calls write before ${GUARD}`,
      `${ENGINE_SITE}: the call of ${GUARD} is not in a try whose catch calls withoutRequest`,
    ]);
  });

  test('finds a work function that calls none of the functions that the list says write, so that a list that is out of date is seen', () => {
    const report = check({
      'ops/internal/Engine.ts': ENGINE.replace(
        'return await write(object.object);',
        'return await send(object.object);'
      ),
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: the work function calls none of write, so the list of the sites is out of date`,
    ]);
  });

  test('finds a runPerObject that is not given a work function that it can read', () => {
    const report = check({
      'ops/internal/Engine.ts': `
        import { runPerObject } from './FileSetEngine';
        export async function mergeAndWriteThing(options) {
          return runPerObject(options);
        }
      `,
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: is not given a work function that the walk can read`,
    ]);
  });

  test('reads a work function that is a method of the object, and one that is a function expression', () => {
    const asMethod = ENGINE.replace(
      'work: async ({ object }) => {',
      'async work({ object }) {'
    );
    const asExpression = ENGINE.replace(
      'work: async ({ object }) => {',
      'work: async function ({ object }) {'
    );
    expect(check({ 'ops/internal/Engine.ts': asMethod }).problems).toEqual([]);
    expect(check({ 'ops/internal/Engine.ts': asExpression }).problems).toEqual(
      []
    );
  });

  test('finds a runPerObject in a function that the list does not name', () => {
    const report = check({
      'ops/internal/Engine.ts': `${ENGINE}
        export async function mergeAndWriteOther({ reads, write }) {
          return runPerObject({ objects: reads, work: async ({ object }) => write(object) });
        }
      `,
    });
    expect(report.problems).toEqual([
      `ops/internal/Engine.ts#function mergeAndWriteOther: calls ${PER_OBJECT} and is not in the list of the sites`,
    ]);
    // and it is an engine that the walk did not know
    expect(report.engines).toEqual([
      'mergeAndWriteOther',
      'mergeAndWriteThing',
    ]);
  });

  test('finds a site on the list that no longer calls runPerObject', () => {
    const report = check({
      'ops/internal/Engine.ts': 'export const nothing = 1;',
    });
    expect(report.problems).toEqual([
      `${ENGINE_SITE}: is in the list of the sites and does not call ${PER_OBJECT}`,
    ]);
  });

  test('finds a call of the check that is not imported from the module of the check, or is imported under another name', () => {
    const elsewhere = ENGINE.replace(
      "from './EsvPlaceholderPrecondition'",
      "from './SomethingElse'"
    );
    const aliased = ENGINE.replace(
      `import { assertEsvPlaceholdersInDataBeforeWrite } from`,
      `import { assertEsvPlaceholdersInDataBeforeWrite as ignored } from`
    );
    // another function that is renamed to the name of the check is not the check
    const renamed = ENGINE.replace(
      `import { assertEsvPlaceholdersInDataBeforeWrite } from`,
      `import { somethingElse as assertEsvPlaceholdersInDataBeforeWrite } from`
    );
    for (const text of [elsewhere, aliased, renamed]) {
      expect(check({ 'ops/internal/Engine.ts': text }).problems).toEqual([
        `ops/internal/Engine.ts: calls ${GUARD} and does not import it from EsvPlaceholderPrecondition under its own name`,
      ]);
    }
  });

  test('finds a push that reaches no engine and no runPerObject', () => {
    const report = check({
      'ops/Foo.ts': `
        import { putThing } from '../api/ThingApi';
        export async function pushFooConfig({ reader, state }) {
          return putThing({ reader, state });
        }
      `,
    });
    expect(report.problems).toEqual([
      `ops/Foo.ts#pushFooConfig: is a push that reaches no engine of the pushes and calls no ${PER_OBJECT}`,
    ]);
    expect(report.pushes['ops/Foo.ts#pushFooConfig']).toEqual([]);
  });

  test('finds a push that calls runPerObject and is not a listed site', () => {
    const report = check({
      'ops/Foo.ts': `
        import { runPerObject } from './internal/FileSetEngine';
        export async function pushFooConfig({ reads }) {
          return runPerObject({ objects: reads, work: async () => {} });
        }
      `,
    });
    expect(report.problems).toEqual([
      'ops/Foo.ts#function pushFooConfig: calls runPerObject and is not in the list of the sites',
      'ops/Foo.ts#pushFooConfig: calls runPerObject and is not one of the listed sites',
    ]);
  });

  test('follows a push through the functions of its file, however deep, and does not loop on a function that calls itself', () => {
    const report = check({
      'ops/Deep.ts': `
        import { mergeAndWriteObjectFolders } from './internal/ObjectFolderEngine';
        export async function pushDeepConfig(o) { return first(o); }
        const first = async (o) => second(o);
        async function second(o) { return o.again ? second(o) : third(o); }
        function third(o) { return mergeAndWriteObjectFolders(o); }
      `,
    });
    expect(report.problems).toEqual([]);
    expect(report.pushes['ops/Deep.ts#pushDeepConfig']).toEqual([
      'mergeAndWriteObjectFolders',
    ]);
  });

  test('does not take a function that is not exported, or one that is not a push of a type, for a push', () => {
    const report = check({
      'ops/Other.ts': `
        import { mergeAndWriteList } from './internal/FileSetEngine';
        async function pushHiddenConfig() { return 1; }
        export async function pushSomething() { return 1; }
        export async function pushconfig() { return 1; }
        export const pushArrowConfig = async () => 1;
        export async function pushRealConfig(o) { return mergeAndWriteList(o); }
      `,
    });
    // the file is looked at (it has a push), and only the push that is exported and named as one is found in it
    expect(report.problems).toEqual([]);
    expect(Object.keys(report.pushes)).toEqual([
      'ops/Kba.ts#pushKbaConfig',
      'ops/Org.ts#pushOrgConfig',
      'ops/Other.ts#pushRealConfig',
    ]);
  });

  test('finds a writer of an IDM config entity in a function that the inventory does not name, and in a method', () => {
    const report = check({
      'ops/New.ts': `
        import { putConfigEntity, patchConfigEntity } from '../../api/IdmConfigApi';
        export async function writeIt({ state }) { return putConfigEntity({ state }); }
        export default (state) => ({ async patchIt() { return patchConfigEntity({ state }); } });
      `,
    });
    expect(report.problems).toEqual([
      'ops/New.ts#function writeIt: calls a writer of an IDM config entity and is not in the inventory',
      'ops/New.ts#method patchIt: calls a writer of an IDM config entity and is not in the inventory',
    ]);
  });

  test('finds a writer that is imported under another name, and one that is called by the namespace of a re-export', () => {
    const aliased = check({
      'ops/New.ts': `
        import { putConfigEntity as store } from './IdmConfigApi';
        export async function writeIt({ state }) { return store({ state }); }
      `,
    });
    expect(aliased.problems).toEqual([
      'ops/New.ts#function writeIt: calls a writer of an IDM config entity and is not in the inventory',
    ]);
    const reExport = check({
      'ops/New.ts': `export { putConfigEntity } from '../api/IdmConfigApi';`,
    });
    expect(reExport.problems).toEqual([
      'ops/New.ts: re-exports from the module of the writers of an IDM config entity (../api/IdmConfigApi), which the walk does not follow',
    ]);
    const typesOnly = check({
      'ops/New.ts': `export type { Thing } from '../api/IdmConfigApi';`,
    });
    expect(typesOnly.problems).toEqual([]);
  });

  test('finds a writer that is taken as a value, in a call as an argument or in an assignment', () => {
    const report = check({
      'ops/New.ts': `
        import { putConfigEntity } from '../api/IdmConfigApi';
        export async function passIt({ state }) { return run(putConfigEntity, state); }
      `,
    });
    expect(report.problems).toEqual([
      'ops/New.ts#function passIt: takes putConfigEntity as a value, so that the walk does not see the call',
    ]);
  });

  test('does not take the writers of another api for the writers of an IDM config entity', () => {
    const report = check({
      'ops/Am.ts': `
        import { putConfigEntity } from '../api/AmConfigApi';
        import { getConfigEntity } from '../api/IdmConfigApi';
        export async function writeIt({ state }) { return putConfigEntity({ state }); }
        export async function readIt({ state }) { return getConfigEntity({ state }); }
      `,
    });
    expect(report.problems).toEqual([]);
    expect(report.configWriterSites).toEqual([
      'ops/Legacy.ts#function importThings',
    ]);
  });
});

describe('the checker of the reads, given a gap', () => {
  const READ = `
import { noteEsvNamesWrittenInFile } from './internal/EsvPlaceholderPrecondition';
export async function readText(reader, path, state) {
  const content = await reader.readFile(path);
  noteEsvNamesWrittenInFile({ text: content, state });
  return content;
}
`;
  const SITE = 'ops/Read.ts#function readText';
  const none: ReadLists = { handedOn: {}, tellers: [] };
  const run = (text: string, lists: ReadLists = none) =>
    findUntoldReads({ 'ops/Read.ts': text }, lists);

  test('finds no problem in a read that is followed by the call, and finds the read', () => {
    const report = run(READ);
    expect(report.problems).toEqual([]);
    expect(report.reads).toEqual([SITE]);
  });

  test('finds a read that is not followed by the call, one whose call is before the read, and one whose call is in another function', () => {
    const missing = run(READ.replace(/  noteEsvNames[^\n]*\n/, ''));
    const before = run(`
import { noteEsvNamesWrittenInFile } from './internal/EsvPlaceholderPrecondition';
export async function readText(reader, path, state) {
  noteEsvNamesWrittenInFile({ text: '', state });
  return await reader.readFile(path);
}
`);
    const elsewhere = run(`
import { noteEsvNamesWrittenInFile } from './internal/EsvPlaceholderPrecondition';
export async function readText(reader, path) { return reader.readFile(path); }
export async function other(content, state) { noteEsvNamesWrittenInFile({ text: content, state }); }
`);
    for (const report of [missing, before, elsewhere]) {
      expect(report.problems).toEqual([
        `${SITE}: reads a file with readFile and is not followed by ${NOTE} in the same function, and is not listed as handing the content on`,
      ]);
    }
  });

  test('accepts a read that is listed as handing the content on, also in a method, and finds a listed read that is gone or that tells the names', () => {
    const handsOn = `
export async function readText(reader, path) { return reader.readFile(path); }
export const watching = { async readFile(path) { return reader.readFile(path); } };
`;
    expect(
      run(handsOn, {
        handedOn: {
          [SITE]: 'reason',
          'ops/Read.ts#method readFile': 'reason',
        },
        tellers: [],
      }).problems
    ).toEqual([]);
    expect(
      run('export const nothing = 1;', {
        handedOn: { [SITE]: 'x' },
        tellers: [],
      }).problems
    ).toEqual([
      `${SITE}: is in the list of the reads and has no readFile call`,
    ]);
    expect(
      run(READ, { handedOn: { [SITE]: 'x' }, tellers: [] }).problems
    ).toEqual([
      `${SITE}: is listed as handing the content on and tells the names itself: take it off the list`,
    ]);
  });

  test('finds a teller that no longer calls the function, and does not take the declaration of a method named readFile for a read', () => {
    expect(
      run('export function parseIt() {}', {
        handedOn: {},
        tellers: ['ops/Read.ts#function parseIt'],
      }).problems
    ).toEqual([
      `ops/Read.ts#function parseIt: is listed as telling the names and does not call ${NOTE}`,
    ]);
    const declaration = run(
      'export const reader = { async readFile(path) { return path; } };'
    );
    expect(declaration.problems).toEqual([]);
    expect(declaration.reads).toEqual([]);
  });
});

describe('the check of the option fromFiles, given a gap', () => {
  const CHECK = `
export async function assertEsvPlaceholdersInDataBeforeWrite({ data, subject = 'x', fromFiles, state }: {
  data: unknown;
  subject?: string;
  fromFiles: boolean;
  state: object;
}): Promise<void> {}
`;
  test('accepts a required option, and finds an optional one, one with a default, one of another type and one that is gone', () => {
    expect(fromFilesIsRequired(CHECK)).toBe(true);
    expect(
      fromFilesIsRequired(
        CHECK.replace('fromFiles: boolean', 'fromFiles?: boolean')
      )
    ).toBe(false);
    expect(
      fromFilesIsRequired(
        CHECK.replace(
          "subject = 'x', fromFiles,",
          "subject = 'x', fromFiles = false,"
        )
      )
    ).toBe(false);
    expect(
      fromFilesIsRequired(
        CHECK.replace('fromFiles: boolean', 'fromFiles: string')
      )
    ).toBe(false);
    expect(fromFilesIsRequired(CHECK.replaceAll('fromFiles', 'fromFile'))).toBe(
      false
    );
    expect(fromFilesIsRequired('export const nothing = 1;')).toBe(false);
  });
});
