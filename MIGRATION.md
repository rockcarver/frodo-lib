# Frodo Library Migration Guide

This page summarizes the breaking changes and deprecations between major
versions of `@rockcarver/frodo-lib` — everything you need to migrate an
application from one major version to the next without deciphering the full
[changelog](CHANGELOG.md).

Function names link to their API documentation. A function listed here is
gone from (or newly deprecated in) the version(s) named in its section.

---

## Upgrading to 5.x

> Upgrading from 4.x? Start with the [upgrade guide](https://github.com/rockcarver/frodo-lib/blob/main/UPGRADING-5.md): one short entry per breaking change, with examples.

### From 4.x

**Root exports** (5.0.0 removes every function and constant from the package
root; these were exported without a deprecation notice in 4.12.0):

- <a name="mcp-root-exports"></a>`@rockcarver/frodo-lib` MCP values: `MCP_POLICY_PRESETS`, `applyCapabilityPolicy`, `describeCapabilityRouting`, `rankCapabilitiesForDeployment`, `hydrateMcpDiscoveryContext`, `MCP_AMBIGUOUS_OBJECT_CONCEPTS`, `MCP_SEMANTIC_OBJECT_SYNONYMS`, `descriptorPatternsSupportFamily`, `discoverManagedObjectFamilies`, `matchManagedObjectFamily`, `normalizeSemanticObjectFamily`, `resolveSemanticObjectFamily`, `MCP_SEMANTIC_TERM_SYNONYMS`, `matchSemanticIdentifiers`, `normalizeSemanticIdentifier`, `capabilityMatchesAnyProfile`, `capabilityMatchesDisabled`, `getMcpProfileDefinition`, `listAllMcpProfiles`, `listMcpProfiles`, `resolveMcpProfileSelection`, `FORGEOPS_DOMAIN_PRODUCT_MAP`, `classifyDomainProduct`, `parseAmDocsVersion`, `parseIdmDocsVersion`, `resolveDocsContext`, `buildCapabilityInventory`, `inferObjectType`, `inferOperationType`, `inferRiskClass`, `buildToolManifest`, `createToolRuntime`, `getRealmFromContext`, `resolveRequestScopedFrodo`, `composeCapabilityPolicy`, `createMcpService` — use the corresponding `frodo.mcp` facade member where available (`policyPresets`, `hydrateDiscoveryContext`, `listProfiles`, `resolveProfileSelection`, `buildCapabilityInventory`, `getRealmFromContext`, `resolveRequestScopedFrodo`, `createService`); internal MCP helpers were removed without replacement. To build a service, hydrate, or resolve a request for a specific instance, call the facade member on that instance instead of passing `frodoInstance` or `frodoRoot`: `const instance = frodo.createInstance({ ... }); instance.mcp.createService(options)`, and likewise `instance.mcp.hydrateDiscoveryContext(options)`, `instance.mcp.buildCapabilityInventory(options)`, and `instance.mcp.resolveRequestScopedFrodo(context)`.
- <a name="terminal-root-exports"></a>`@rockcarver/frodo-lib` terminal values: `theme`, `themeForMode`, `resolveThemeMode`, `FRODO_COLOR_THEME_ENV_KEY`, `contrastRatio`, `TerminalContrastFilter` (value), `ALL_ANSI_COLOR_NAMES`, `detectTerminalBackgroundRgb`, `matchBackgroundPreset` — use the corresponding `frodo.utils.terminal` member.
- <a name="schema-root-exports"></a>`@rockcarver/frodo-lib` managed-object-schema values: `buildManagedObjectSchemaPropertyPayload`, `extractManagedObjectSchemaPropertyFields`, `MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES`, `navigatePropertyPath`, `navigateToPropertyContainer`, `parseSubPropertyPath`, `removeSchemaProperty`, `setSchemaProperty`, `buildManagedObjectTypeSchema`, `MANAGED_OBJECT_TYPE_DEFAULT_ICON`, `buildManagedObjectSchemaRelationshipPropertyPayload`, `extractManagedObjectSchemaRelationshipPropertyFields`, `inferManagedObjectSchemaRelationshipReverseIdentity`, `toManagedObjectSchemaRelationshipReverseFields` — use the corresponding `frodo.idm.managed.schema` member.

**Removals** (completing the v2.0.0/v4.0.0 deprecation sweeps that earlier
releases missed):

- <a name="variable-functions-removed"></a>`frodo.cloud.variable`: `getVariable`, `getVariables`, `putVariable`, `setVariableDescription` — replaced by `readVariable`, `readVariables`, `createVariable`/`updateVariable`, `updateVariableDescription` (same module)
- <a name="journey-classification-removed"></a>`frodo.authn.journey`: `isCustomJourney`, `isPremiumJourney`, `isCloudOnlyJourney`, `getJourneyClassification` — removed without replacement; Frodo no longer classifies journeys as custom/standard/cloud-only/premium (deprecated since 4.0.0). The `JourneyClassificationType` type and `JourneyClassification` enum were removed with them
- <a name="node-classification-removed"></a>`frodo.authn.node`: `isPremiumNode`, `isCloudOnlyNode`, `isCloudExcludedNode`, `isDeprecatedNode`, `isCustomNode`, `getNodeClassification` — removed without replacement; Frodo no longer classifies nodes as standard/custom/cloud/excluded/premium/deprecated (deprecated since 4.0.0). The `NodeClassificationType` type and `NodeClassification` enum were removed with them
- <a name="service-accounts-check-removed"></a>`frodo.cloud.serviceAccount.isServiceAccountsFeatureAvailable` — removed without replacement. It answered from the tenant's feature list, which the admin UI does not consult before it shows service accounts, and a list that could not be read looked the same as a missing feature. Create the service account (`createServiceAccount`) and handle the error
- <a name="has-feature-removed"></a>`frodo.cloud.feature.hasFeature` — removed; it had no other use than the check above. To ask whether the environment has a feature, read the list (`frodo.cloud.env.readEnvFeatures()`, or `frodo.cloud.feature.readFeatures()` and the rows with `source: 'cloud'`): a refused read is then an error or an outcome, not `false`
- <a name="state-features-removed"></a>`state.getFeatures` and `state.setFeatures`, and the `features` option of `createInstance`, which only held the list that `hasFeature` read — removed without replacement

**Behavior changes**:

- **A write that is answered with a body the API does not send fails.** A
  `PUT`, `POST`, `PATCH` or `DELETE` to a resource API that is answered with
  status 200 or 201 and a body that is not JSON (a sign-in page of a proxy, for
  example) throws a `FrodoError` (`the write is not confirmed`), and so does a
  `PUT` to AM or IDM that is answered with an empty body. Before, the call
  succeeded. The authentication and OAuth 2.0 endpoints, and the install and
  uninstall of an environment feature, are not checked.
- <a name="upper-environment-credentials"></a>**Credentials of an upper environment are not saved next to the master key
  that encrypts them.** On PingOne Advanced Identity Cloud, a connection profile
  takes a password, a service account key, a log API key or an Amster private
  key only for a `development` or `other` environment (sandbox, demo), judged by
  `promotionTierInfo.tierDisplayName` of the environment info endpoint, else
  `tier`, while the master key is a file on the local disk. A UAT, staging or
  production environment, and one whose environment cannot be read (the read
  fails, or there is no sign-in before the save and the profile holds no name of
  its environment yet), is refused with the error code
  `CREDENTIAL_STORAGE_REFUSED`, before anything is written and before a service
  account is made. A save that nobody asked for, such as the one after a
  sign-in, leaves the new credential out and writes the rest. The key is held
  elsewhere, and nothing is refused, when `FRODO_MASTER_KEY` gives its value, or
  when the key file in use lies on a Linux file system in memory (tmpfs or
  ramfs, such as a mounted secret), and in both cases no copy of the key is on
  the disk: not in `~/.frodo/masterkey.key`, and not in a file that
  `FRODO_MASTER_KEY_PATH` names on a disk. ForgeOps and self-managed AM are not
  affected; a save without a sign-in whose deployment type is not known counts as
  Cloud. Another deployment type does not lift the rule by itself: a profile that
  is a Cloud one stays one, and after a sign-in only a host that answers
  `/environment/info` with 404 is taken as not Cloud. So adding a credential for
  a ForgeOps or self-managed host after a sign-in now asks that path; a host that
  answers it with a refusal, an error or a page is treated as an upper
  environment.
  What to change: give the key with `FRODO_MASTER_KEY` or a mounted file and
  remove its copies from the disk, sign in without saving credentials, or call `state.setAllowLocalMasterKey(true)`
  when the user accepts it; the profile then records the acceptance
  (`allowLocalMasterKey`) and later saves are not refused. Profiles saved
  before keep working with what they hold, and take no new credential (a new log
  API key or service account included); a caller can ask
  `frodo.conn.readStoredCredentialExposure(host)` to tell their users. A profile
  now also records the name of its environment (`tierDisplayName`), and saving a
  Cloud profile after a sign-in reads the environment info endpoint.

- <a name="record-and-replay"></a>**Record and replay of HTTP traffic (`FRODO_MOCK`) is no longer part of the
  published package.** Until now the package contained Polly, so a program that
  set `FRODO_MOCK` recorded or replayed without anything more. Now it installs
  the packages itself: `npm install --save-dev @pollyjs/core@6
  @pollyjs/adapter-node-http@6 @pollyjs/persister-fs@6` (see
  [Installing the packages](RECORD_REPLAY.md#installing-the-packages)). Without
  them, a process that sets `FRODO_MOCK` is refused: every request fails with
  `FRODO_MOCK is set, but record and replay is not available ...` and nothing is
  sent. Unset `FRODO_MOCK` for a run that must reach a server. A single-file
  build of a program cannot load packages that are installed beside it: it
  records or replays only if it was built where they were installed. A clone of
  this repository records and replays as before, and so does a clone of
  frodo-cli, which has the three packages as its own development dependencies.
  Nothing changes for a program that does not set `FRODO_MOCK`.
- <a name="environment-features-read"></a>**A service account that was granted only `fr:idc:feature:read` can read the
  features of the environment.** A login asks for `fr:idc:feature:*`, which the
  platform refuses such an account, and never asked for the read scope, so the
  features of the environment were reported `not-applicable`. When the token of a
  service account session has neither scope, the read now asks once for a token
  with `fr:idc:feature:read` alone and reads with it (`readEnvFeatures`,
  `readEnvFeature`, and the reads of `frodo.cloud.feature`). Such a session makes
  one more token request for each of these reads, also when the account has no
  feature scope at all and the request is refused; the outcome is then
  `not-applicable` as before. Installing and uninstalling still need
  `fr:idc:feature:*`.
- <a name="gateway-scopes"></a>**The gateway scopes are known scopes.** `fr:idc:gateway:*` and
  `fr:idc:gateway:read` are in the available scopes of a service account, and
  `fr:idc:gateway:*` is in its default scopes: a new service account gets it
  where the tenant offers it. A login with the default list asks for it, and an
  account that was not granted it costs one more token request for every fresh
  token, as for any default scope that an account lacks (a cached token costs
  none, and a connection with a saved scope list is not affected).
- <a name="features-api-no-user-login"></a>**A refused call to the features API no longer logs in with the user name and
  password of the connection.** When a session lacked a scope, the library went
  on to the next credential that it holds, a user name and password included.
  Such a login asks for no scope of the features API, so it ended at the same
  refusal, after it had asked for a second factor where the account has one. It
  is left out now for these scopes. A service account is still tried, and every
  other scope behaves as before.
- <a name="exports-encrypt-secrets"></a>**An export encrypts the secrets that the tenant answers in the clear.**
  Every `export*` function of the library (the facade), and what it hands to a
  result callback, holds `{ "$frodoSecret": { "version": 2, "algorithm":
  "scrypt-aes-256-gcm", "keyId": "...", "value": "..." } }` in place of a secret
  (with `"list": true` for a list, such as the lines of a script). What is
  encrypted is what a pull would replace with a variable, and whole values that
  no variable can stand for, such as a script that holds a private key. ESV
  secret values (encrypted by the tenant), ESV variables, `$crypto` values,
  references, empty values, themes, e-mail templates, policy sets, internal
  roles and circles of trust stay as they were; so does
  `rawConfig.exportRawConfig`. The key is `FRODO_EXPORT_KEY` when it is set,
  else frodo's master key, which the export creates when there is none; without
  a key the export fails. What to change:
  - A caller that reads what an export returns calls
    `frodo.utils.secrets.decryptSecrets(result)`. `encryptSecrets` encrypts
    data that was read and is written to a file.
  - Every `import*` function of the library opens the entries, with whichever of
    `FRODO_EXPORT_KEY`, `FRODO_MASTER_KEY` and the master key file matches. It
    creates no key. Where none matches, everything else is written and the
    tenant's values are kept: a value that the tenant does not have is left out,
    a new object is created without it (a new script or configuration whose
    source is encrypted is not created), an object whose file changes where a
    kept value would be sent (a host, URL, port and the like) is left
    unchanged, and a partial update drops the operations that hold one. Each is
    a warning. A write that cannot be made safely sends nothing, with the new
    error code `ENCRYPTED_SECRET_NOT_KEPT`.
  - Move files between machines with the same `FRODO_EXPORT_KEY`.
  - Do not import an export of this version with an earlier version of frodo:
    where an object has no schema, such as IDM configuration, it stores the
    entry itself as the value.
  - Other tools that read export files see an object where a secret was.
  - An MCP tool call neither encrypts nor opens: exports answer as before (with
    secrets shown as `<frodo:masked>`), and an entry in an argument is taken as
    the mask.

  See
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md,
  secrets are never exported in the clear.
- <a name="encrypted-entries-stay-in-place"></a>**An encrypted entry of an export opens only where the export wrote it.** Its
  value is tied to the kind of object, the id the object stands under and the
  path to the value, with the ids, names and types of the object and of every
  object on the way. It is not tied to the realm or the host. The entries are of
  `"version": 2`.
  - **Exports that an earlier 5.0.0 prerelease encrypted (`"version": 1`) no
    longer open.** An import of one writes everything else, keeps the tenant's
    values and warns. Export again from the tenant. Where the tenant no longer
    has the values, open the old file with the version that wrote it
    (`frodo.utils.secrets.decryptSecrets`) and encrypt it with this one
    (`frodo.utils.secrets.encryptSecrets`), or put the secret itself in the
    place of the entry.
  - `import*` functions and `decryptSecrets` refuse the whole data, with nothing
    imported, when an entry stands where an export did not write it or was
    changed. These edits of an export now do that: moving or copying an entry to
    another member or object, such as to make a second client or connector from
    one; changing the `_id`, `id`, `name`, `uuid`, `entityId`,
    `entityLocation`, `serviceName`, `secretId`, `aiAgentIdentityUid` or `_type`
    of the object that holds a secret or of an object on the way to it; moving a
    SAML provider between hosted and remote; changing what tells an entry of a
    list apart (its `_id`, `id`, `name`, `kid`, `config.name`, `target`,
    `header` or `key`), or adding a second entry with the same one; reordering
    entries that have none; and putting an entry inside a JSON text. Put the
    secret itself in the place of the entry instead.
  - `rawConfig.importRawConfig` (and so a push of raw configuration) opens no
    entry: no export writes one there. `idm.config.importSubConfigEntity` opens
    entries of a managed object definition only.
  - A caller that takes a part of an export and merges it into another object,
    such as a property definition into a managed object, opens it with
    `decryptSecrets` first.
  - An import refuses data whose entries have more than 1000 different salts.
    Each export run adds one, so only a very large collection of files from
    separate runs can reach that: import it in parts.
  - An object that an `export*` function hands to its result callback opens in
    the export document that holds it, for example
    `decryptSecrets({ application: { [client._id]: client } })`. A SAML provider
    that is handed to a callback opens on its own only.
  - The address fields of an object, such as a host or a URL, are not tied to
    its secrets. Someone who can edit an export can change where a secret is
    used, so review changes to hosts and URLs before an import.
- <a name="file-set-pulls-write-variables"></a>**A pull to a file set writes a variable in place of a secret.** For the types
  below, a pull no longer writes a secret as the tenant answers it. Where an
  object holds one (see how a secret is told, below), the file holds
  `${TYPE_REALM_OBJECT_MEMBER}` in its place and the pull gives a `notice`
  finding that names the place and the variable, never the value. A push fills the
  variable with the value of that name, and fails for that object, with nothing
  sent for it, when there is none. A reference (`&{...}`, `${...}`, also behind
  `Bearer` or `Basic`), an empty value, a boolean and an encrypted value
  (`$crypto`) stay as they are. A secret
  that no variable can stand for (a number, or a private key or an address with a
  password inside a script) gives the object no file and a `refused` finding. The
  variable is named after the object and the place alone; a realm or an object
  name that is not lower-case letters and digits ends it with a checksum. An
  entry of a list is named by its `_id`, `id`, `name`, `kid`, `config.name`,
  `target`, `header` or `key`, and else by a checksum of what it holds besides
  its secrets, never by where it stands, so that a value kept for a variable
  does not go to another entry; an object with two secrets in entries that
  nothing tells apart gets no file. An entry that is a text is named by where it
  stands. What counts as a secret is in `frodo.utils.secrets`
  (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md,
  secrets are never exported in the clear).

  How a secret is told. The name of a member is compared whole, in any case,
  with or without `_` and `-`, with a list of names (`password`, `secret`,
  `clientSecret`, `apiKey`, `privateKey`, `userpassword` and the others in
  `src/utils/secrets/SecretNames.ts`); a member whose name ends in `password`,
  `passwd`, `pwd`, `secret`, `passphrase`, `credentials`, `apiKey`,
  `privateKey`, `secretKey` or `secretAccessKey`, also numbered (`dbPassword`,
  `ssl.keystore.password`, `dvAPIKey`), is one when it holds a text that is not
  `true` or `false`. A name that only contains such a word (`passwordAttribute`,
  `secretLabelIdentifier`) is not. Below a member whose name ends in `headers`
  or `headersMap` a header is a credential when its name holds `token`, `secret`, `key`, `auth`, `password`,
  `cookie` or `credential`. Whatever its name, a value that is a private key or
  an address with a password is a secret. Not seen, and so written as before: a
  secret under any other name, inside a text that is JSON or lines of
  `name=value`, or written into the code of a script. A member called `key` or
  `token` in a list of free settings gets a variable although it may hold none.

  The types:
  - `authn` (the authentication settings of a realm): a shared secret in the
    clear, or a member named like a secret, gets a variable
    (`${AUTHN_ALPHA_SECURITY_SHAREDSECRET}`), where the pull wrote no file for the
    realm. A push still takes no secret that was written into a file as it is.
  - `email-provider`: a password, a client secret or another secret of the
    provider that the tenant answers in the clear gets a variable; an encrypted
    one (`$crypto`) stays as it was.
  - `audit`: a password or a token of an event handler (`password`,
    `authzToken`) that the tenant answers in the clear gets a variable.
  - `custom-nodes`: the default value of a property that is named like a secret
    gets a variable; a node type whose script holds a private key or an address
    with a password gets no file.
  - `scripts`: a script whose text holds a private key or an address with a
    password gets no file and a `refused` finding (no variable can stand inside a
    script). This also applies to the scripts that the journeys and the
    applications pull.
  - `agents`: the password of an agent (`userpassword`) that the tenant answers
    in the clear gets a variable. A private key set keeps a variable of its own
    (see the entry on the variables of key sets).
  - `schedules`: a secret in the configuration of a schedule (the globals or the
    context of its script) gets a variable; a schedule whose script holds a
    private key or an address with a password gets no file.
  - `endpoints`: a secret in the configuration of a custom endpoint gets a
    variable; an endpoint whose script holds a private key or an address with a
    password gets no file.
  - `iga-workflows`: a secret of a workflow or of a step (a header such as
    `Authorization`, a password) gets a variable; a workflow with a script that
    holds a private key or an address with a password gets no file.
  - `managed-objects`: the default value of a property that is named like a
    secret gets a variable; the definitions of password properties and the key of
    an encryption stay. A type whose script holds a private key or an address
    with a password gets no file.
  - `connector-mappings`: the `default` of a property of a mapping whose target
    is a password gets a variable; a mapping whose script holds a private key or
    an address with a password gets no file. The mappings of an application
    (`pullApplicationsConfig`) follow the same rule.
  - `journeys`: a secret of a node that the tenant answers in the clear (an API
    key, a client secret, a private or a signing key, and the like, as many
    partner nodes answer them) gets a variable. A member that the platform marks
    as a password is answered as `null` and stays. A journey with a node that
    holds a secret that no variable can stand for gets no file.
  - `services`: a secret of a service or of one of its next descendents that the
    tenant answers in the clear gets a variable. A member that the platform marks
    as a password is not answered, or as `null`, and stays.
  - `connector-definitions`: the references `&{esv.connector...}` that the pull
    writes for the secrets of a connector stay as they were, with the same names.
    A secret that no reference stands for, such as a member `dbPassword` or
    `adminPassword` of the properties of a connector, or an address with a
    password, gets a variable (`${CONNECTOR_DEFINITIONS_...}`). The connectors
    of an application (`pullApplicationsConfig`) follow the same rule.
  - `remote-proxies`: the references `&{esv.remote.proxy...}` stay as they were,
    with the same names. A secret that no reference stands for, such as a member
    `adminPassword` or an address with a password, gets a variable
    (`${REMOTE_PROXIES_...}`).
  - `saml-providers`: every secret of a provider gets a variable
    (`${SAML_PROVIDERS_...}`), also where a prerelease of 5.0.0 wrote a reference
    `&{esv.saml.provider...}` (see the entry on the SAML2 providers below). The
    providers of an application follow the same rule.
  - `service-objects`: a secret of a found object gets a variable
    (`${SERVICE_OBJECTS_...}`) and a `notice` finding, where the object got no
    file and a `refused` finding before. So does an override that holds a value
    in the clear. A boolean at such a property is written as it is. An encrypted
    value of the tenant (`$crypto`) and a number at such a property still give no
    file.
  - `connector-servers` and `idm-authentication`: a secret in the clear, such as
    the `key` of a remote connector server or `rsFilter.clientSecret`, gets a
    variable (`${CONNECTOR_SERVERS_...}`, `${IDM_AUTHENTICATION_...}`) and a
    `notice` finding, where the pull wrote no file and a `refused` finding
    before. So does a reference with a default. A boolean at such a member is
    written as it is. A number at such a member still gives no file, and so does
    a list of the connector servers that is not a list of objects. The connector
    servers keep the stock reference of ForgeOps as it is.
  - `telemetry`: the headers keep their placeholders
    (`${TELEMETRY_HEADER_...}`). A `token`, a `basicAuth.password`, another
    secret in the clear and an endpoint with a user name or a password get a
    variable (`${TELEMETRY_...}`) and a `notice` finding, where the exporter got
    no file and a `refused` finding before. A boolean at a member called like a
    secret is written as it is; a number there and a `basicAuth` that is not an
    object still give no file.
  - `oauth-issuers`: a private key set keeps a variable of its own. Any other
    secret in the clear gets a variable (`${OAUTH_ISSUERS_...}`).
  - `oauth-software-publishers`: a private key set keeps a variable of its own. A
    `userpassword` or another secret in the clear gets a variable
    (`${OAUTH_SOFTWARE_PUBLISHERS_...}`).
  - `oauth-cimd-profiles`: a private key set keeps a variable of its own. A
    `userpassword` or another secret in the clear gets a variable
    (`${OAUTH_CIMD_PROFILES_...}`).
  - `aiagents`: a private key set keeps a variable of its own. A `userpassword` or another
    secret in the clear gets a variable (`${AIAGENTS_...}`).
  - `applications`: this does not change the variables of the client secret and
    of the key set (`${APP_...}`). Another secret of the record or of the
    client, such as a `password`, gets a variable (`${APPLICATIONS_...}`). The
    `key` of the single sign-on of a SAML application (`ssoEntities.key`) is an
    id and stays as it is. The settings of the user interface of an application
    (`uiConfig`) that are about a property called like a secret are not a secret.

- <a name="sub-realm-themes"></a>**The themes of a sub-realm are not supported.** The
  themes of a realm are under its name in the theme document of the tenant
  (`ui/themerealm`), and a sub-realm can have the name of another realm. So
  `createTheme`, `updateTheme`, `updateThemeByName`, `updateThemes`,
  `importThemes`, `deleteTheme`, `deleteThemeByName` and `deleteThemes` of
  `frodo.theme` refuse a sub-realm, a journey import and a full import report
  themes that they cannot write there, `pullThemesConfig` leaves a sub-realm
  out with a finding, and `pushThemesConfig` fails a sub-realm that the file
  set holds themes for. Before, these wrote and deleted under the name of the
  sub-realm, or under its whole path. The password policy and the organization
  privileges of a sub-realm are refused in the same way.
  Identity Cloud has no sub-realms: there too the writes, the deletes and the
  push of themes refuse a realm written as a path of more than one name
  (`alpha/x`), which would be the key of the realm `x`. Slashes before and
  after a name are no path: `/alpha` is `alpha`.
- <a name="theme-realm-key"></a>**The theme functions take the last name of a realm as its key.** A realm
  written `/alpha` or `alpha/` is the key `alpha`. Before, `readTheme`,
  `readThemeByName`, `updateTheme`, `updateThemeByName`, `deleteTheme`,
  `deleteThemeByName`, `deleteThemes` and the file-set pull and push took the
  text as it was, so themes could be written under a key `/alpha` or
  `parent/child`. Such a key stays in the theme document and is no longer read:
  remove it, or write its themes again under the realm.
- <a name="sub-realm-paths"></a>**Sub-realms are addressed by their path (ForgeOps and classic).** A pull of
  every realm asks for `parent/child`, where it asked for `child`, which is a
  realm directly below the root realm. A push of every realm now also pushes
  `realms/parent/child`: a folder below a realm folder that holds a folder of
  a type. Before, it was left alone. A sub-realm whose name is that of such a
  folder (`themes`, `journeys`, ...) has no folder of its own and is refused.
- <a name="sub-realm-organization-privileges"></a>**`pullOrgPrivilegesConfig` of every realm no longer reads the organization
  privileges of a sub-realm** (`<child>OrgPrivileges`), and with no other
  finding its file set owns the folder `org-privileges`. A caller that removes
  what an owned folder holds and the set does not removes a file of that name
  that an earlier pull wrote.
- <a name="host-user-information"></a>**The user information of a host is not stored or written any more.** A host
  may be typed with it (`https://user:password@host/am`). `frodo.cache` keys a
  cached session by the host without it and keeps that host, so
  `listCachedSessions` returns it without user information, and
  `deleteHostTokens` finds the sessions with or without it. An entry that an
  earlier version wrote with user information is removed when the cache starts
  or is purged, and the next login writes a new one. The text of an error
  (`getCombinedMessage`, `toString`), the lines that name a failed request and
  the messages of the connection profiles leave the user name and the password
  out; `JSON.stringify` and `inspect` of an error keep the user name of a URL
  and replace the password, as before. What to change: an application that
  compares `session.host` with a host it holds compares both without user
  information.
- <a name="frodo-credential-variables"></a>**The environment is never read for Frodo's own credential variables.** With
  `state.setUseProcessEnvironmentForPlaceholders(true)`, a placeholder
  `${NAME}` whose name is one of `FRODO_SA_JWK`, `FRODO_PASSWORD`,
  `FRODO_NEW_PASSWORD`, `FRODO_AMSTER_PRIVATE_KEY`, `FRODO_AMSTER_PASSPHRASE`,
  `FRODO_MASTER_KEY`, `FRODO_LOG_KEY`, `FRODO_LOG_SECRET`,
  `FRODO_AUTHENTICATION_HEADER_OVERRIDES`,
  `FRODO_CONFIGURATION_HEADER_OVERRIDES`, `FRODO_MCP_AUTH_TOKEN` or
  `FRODO_CI_PAT` now has no value, and the push fails and names it. The same
  holds for the variable that the value of a secret is looked up in on import.
  To migrate, hand the value over under another variable name, or put it into
  the state yourself (`setEnv`), which is used as before.
- <a name="ci-cloud-credential-variables"></a>**The environment is not read for the credential variables of a CI system, a
  cloud provider or a package registry either.** With
  `state.setUseProcessEnvironmentForPlaceholders(true)`, a placeholder
  `${NAME}` with one of these names (in any case) now has no value, and the push
  fails and names it:
  - GitHub: `GITHUB_TOKEN`, `GH_TOKEN`, `GH_ENTERPRISE_TOKEN`,
    `GITHUB_ENTERPRISE_TOKEN`, `GITHUB_PAT`, `HOMEBREW_GITHUB_API_TOKEN`,
    `ACTIONS_RUNTIME_TOKEN`, `ACTIONS_ID_TOKEN_REQUEST_TOKEN`
  - GitLab: `CI_JOB_TOKEN`, `CI_JOB_JWT`, `CI_JOB_JWT_V1`, `CI_JOB_JWT_V2`,
    `CI_REPOSITORY_URL`, `CI_REGISTRY_PASSWORD`, `CI_DEPLOY_PASSWORD`,
    `CI_DEPENDENCY_PROXY_PASSWORD`, `GITLAB_TOKEN`, `GITLAB_PRIVATE_TOKEN`,
    `GITLAB_ACCESS_TOKEN`
  - AWS: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`,
    `AWS_SECURITY_TOKEN`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`,
    `AWS_CONTAINER_AUTHORIZATION_TOKEN`, `AWS_BEARER_TOKEN_BEDROCK`
  - Azure: `AZURE_CLIENT_SECRET`, `AZURE_CLIENT_CERTIFICATE_PASSWORD`,
    `AZURE_PASSWORD`, `AZURE_CREDENTIALS`, `AZURE_STORAGE_KEY`,
    `AZURE_STORAGE_SAS_TOKEN`, `AZURE_STORAGE_CONNECTION_STRING`,
    `AZURE_DEVOPS_EXT_PAT`, `ARM_CLIENT_SECRET`,
    `ARM_CLIENT_CERTIFICATE_PASSWORD`, `ARM_ACCESS_KEY`, `ARM_SAS_TOKEN`,
    `SYSTEM_ACCESSTOKEN`
  - Google: `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CREDENTIALS`,
    `GOOGLE_CLOUD_KEYFILE_JSON`, `GCLOUD_KEYFILE_JSON`, `GCLOUD_SERVICE_KEY`,
    `GCP_SA_KEY`, `GCP_SERVICE_ACCOUNT_KEY`, `GOOGLE_OAUTH_ACCESS_TOKEN`,
    `CLOUDSDK_AUTH_ACCESS_TOKEN`, `GOOGLE_API_KEY`, `FIREBASE_TOKEN`
  - package and container registries: `NPM_TOKEN`, `NPM_AUTH_TOKEN`,
    `NODE_AUTH_TOKEN`, `NPM_CONFIG__AUTH`, `NPM_CONFIG__AUTHTOKEN`,
    `NPM_CONFIG__PASSWORD`, `YARN_NPM_AUTH_TOKEN`, `PYPI_TOKEN`,
    `TWINE_PASSWORD`, `DOCKER_PASSWORD`, `DOCKER_AUTH_CONFIG`,
    `DOCKERHUB_TOKEN`, `DOCKERHUB_PASSWORD`
  - others: `CIRCLE_TOKEN`, `CIRCLE_OIDC_TOKEN`, `CIRCLE_OIDC_TOKEN_V2`,
    `BITBUCKET_TOKEN`, `BITBUCKET_APP_PASSWORD`, `BITBUCKET_STEP_OIDC_TOKEN`,
    `BUILDKITE_AGENT_ACCESS_TOKEN`, `TF_TOKEN_APP_TERRAFORM_IO`, `TFE_TOKEN`,
    `ATLAS_TOKEN`, `VAULT_TOKEN`, `DIGITALOCEAN_ACCESS_TOKEN`,
    `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_API_KEY`, `HEROKU_API_KEY`,
    `VERCEL_TOKEN`, `NETLIFY_AUTH_TOKEN`, `SONAR_TOKEN`, `CODECOV_TOKEN`,
    `SSH_PRIVATE_KEY`

  Every other name is filled as before, so a variable that a pipeline names
  itself keeps working. A value is taken from the environment only when the
  process has a variable of exactly the name (on Windows the case aside). The same holds for the variable that the value of a
  secret is looked up in on import. To migrate, rename the placeholder, or put
  the value into the state yourself (`setEnv`, `setEnvs`), which is used as
  before: a value that a caller gives by name, from a file or an option that it
  chose, fills like any other. The names of the variables that were taken from
  the environment are noted and `state.getNamesTakenFromProcessEnvironment()`
  answers them, never a value.
- <a name="redirects-without-credentials"></a>**A redirect to another server takes no credential along.** When a tenant
  API answers with a redirect to another host or port (from `https` to `http`
  too), a read is followed with no header that says who is asking. A request
  that writes or signs in is refused instead of followed, except where the HTTP
  client turns it into a read: a `POST` answered with 301, 302 or 303, and any
  request answered with 303, is followed as a `GET` without its body and
  without credentials, and that answer is taken as the answer of the request. A
  redirect within the same server, and one from `http` to `https` on the
  default ports, behaves as before.
- <a name="secret-file-modes"></a>**A file with a secret in it is readable by its owner only.** `saveToFile`,
  `saveJsonToFile`, `saveTextToFile` and `appendTextToFile` set the mode 0600
  on a file whose text holds private key material, an encrypted value or the
  value of a secret, also on a file that was there before. A job that reads
  such a file as another user has to change the mode itself.
- <a name="proxy-auto-config"></a>**Proxy auto-config (PAC) scripts are no longer supported.** A value of a
  proxy variable (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` or a lower case
  form) that names a PAC script (`pac+http://`, `pac+https://`, `pac+file://`,
  `pac+ftp://`, `pac+data://`) made the library fetch the script and run it to
  choose the proxy. A request that such a value applies to is now refused before
  anything is sent, with a message that says so; it is not sent without a proxy
  instead. A form without `//`, such as `pac+data:...`, never ran a script (it
  failed as an invalid proxy URL) and now gets the same message. To migrate, set
  the variable to the proxy server that the script names (`http://`, `https://`
  or a SOCKS URL) and list the hosts that need no proxy in `NO_PROXY`. Every
  other proxy setting behaves as before.
- <a name="npm-proxy-settings"></a>**The proxy settings of npm are no longer read.** Besides `HTTP_PROXY`,
  `HTTPS_PROXY`, `ALL_PROXY` and `NO_PROXY` (upper or lower case), the library
  also read `npm_config_proxy`, `npm_config_http_proxy`,
  `npm_config_https_proxy` and `npm_config_no_proxy`, which npm sets for the
  programs it starts (`npm run`, `npx`) from its own configuration. They are
  ignored now, so a proxy that only npm's configuration named is no longer
  used: the request goes straight to the target. To migrate, set `HTTPS_PROXY`
  (and `HTTP_PROXY` and `NO_PROXY` as needed).
- <a name="exporter-headers-hidden"></a>**`--curlirize` output and error views hide the headers of an exporter.** In a
  body that has an `endpoint` beside its `headers` (a log exporter), every header
  value is written as `<redacted>`; the names and values that only name another
  value (`&{esv.name}`) stay. What is sent does not change, and
  `setCurlirizeSecrets(true)` shows the curl output unmasked.
- <a name="chosen-sign-in"></a>**A chosen sign-in is not exchanged for another credential.** After a forced
  user login, a `credentialOverride`, the browser or a preference of the
  connection profile, a call that needs more rights fails; it does not go on to
  the service account of the environment or to another credential, and a token
  refresh logs in with the chosen credential again. The error of the call says
  that a held credential was not used. What to change: choose a credential that
  has the rights, or choose none.
- <a name="saved-sign-in-preference"></a>**A saved preference is honoured when the environment holds a service
  account.** A connection profile whose preferred sign-in is the user, the
  Amster key or the browser is loaded and used, where `FRODO_SA_ID` or
  `FRODO_SA_JWK` logged in as the service account before. A service account
  that the caller puts into the state, a `credentialOverride` and a forced user
  login still come first. What to change: where a job has to use the service
  account of its environment, override the credential (`svcacct`) or remove the
  preference from the profile.
- <a name="debug-output-masked"></a>**Debug output masks credentials.** What the debug handler receives has the
  values of sensitive names and what is a credential by its shape replaced by
  `<redacted>`, in a text and in an object, and the login no longer writes the
  session token or the answer of the authentication. There is no switch to show
  them. A debug handler of your own also receives an error as a plain object
  with its `name` and `message` (the view that an error gives when it is
  serialized), without the stack and not as an `Error` instance, and the text
  `<redacted>` for an object that cannot be serialized (one that holds itself,
  for example).
- <a name="more-redaction"></a>**Debug output, curl output and error views write `<redacted>` in more
  places.** They use one set of rules for what is a secret, the set that the
  recordings of the tests are checked with (`frodo.utils.secrets`), so a value
  that a log reader saw before can be hidden now, for example a device code, a
  numbered password field or a signature in a URL. `setCurlirizeSecrets(true)`
  shows the curl output unmasked. The digests of a security baseline do not
  change.
- <a name="mcp-results-masked"></a>**The results of MCP tools show secrets as `<frodo:masked>`.** The MCP tool
  runtime (`frodo.mcp.createService`) replaces in every result the value of a
  member whose name says that it is a secret, the headers of a log exporter and
  the values of headers that carry a credential, private keys, addresses that
  hold user information, and the same inside a JSON text such as the content of
  a file of a file set. The results of the calls that answer with a secret as a
  whole (reading a secret value, decrypting, the tokens of a login) are masked
  entirely. `null`, a reference (`&{esv.name}`, `${NAME}`) and an encrypted
  value (`$crypto`) stay, and the calls that make a new secret (a log API key, a
  token grant, a private key) return it. What to change: a client that needs the
  values starts the server with `state.setShowSecretsInToolResults(true)`. No
  tool can set it. The functions of the library outside the MCP tool runtime
  answer as before.
- <a name="mcp-masked-writes"></a>**A write that carries `<frodo:masked>` keeps the stored value, or nothing is
  sent.** Every `PUT` of the library that holds it reads the object at the same
  address and sends the stored value in its place. A stored value is kept only
  for the same object at the same destination: a write that keeps one and
  changes or adds a member that names a host, URL, URI, endpoint, server,
  address, port, domain, issuer or proxy, or a value that is an absolute URL, is
  not sent; give the secret itself then. A destination that the write leaves out
  is no change, and a new list entry that brings its own secret, beside entries
  that keep theirs, is fine. Nothing is sent either for a request that creates an
  object, a `POST` or a `PATCH`, an object with no stored value at that place, an
  entry of a list that cannot be matched to one stored entry, and a
  `<frodo:masked>` inside a longer text. The write is refused with the new error
  code `MASKED_VALUE_NOT_KEPT`, which the errors that wrap it carry too. This
  holds for every caller, so the text `<frodo:masked>` itself can no longer be
  stored in a tenant.
- <a name="security-report-masking"></a>**The text of a security report masks more.** Besides the user information of
  an address and bearer tokens, a report now writes `***` for PEM private keys
  and for the value of `name=value` or `"name":"value"` when the name is that of
  a secret. A mitigation is not journaled, and so not applied, when a value that
  it would keep holds one of these.
- <a name="requests-checked"></a>**Every request of the library is checked, in one place, before it is sent.**
  The request layer (the one place that every function, `frodo.factory`, the
  MCP server and the command line `frodo shell` send through) refuses a request
  whose path leaves the route that the library meant, and nothing is sent: the
  call fails with a `FrodoError` that has the new code `REQUEST_PATH_REFUSED`
  (`FrodoError.codes` lists it) and a fixed text that never holds the URL or
  the value, for example `The request was not sent: a segment of its path is
  "." or ".." (also written as %2e, ..;x, or with blanks around it).` The check
  runs before the credential is resolved, so a refused request causes no login,
  no refresh of a token and no escalation of the credential, and it is never
  retried. What is refused on every path: a segment that is `.` or `..` (also
  written `%2e%2e`, `.%2E`, `..;x`, `.. ` with blanks, or escaped twice as
  `%252e%252e`), a backslash (also `%5c`), a slash that is written `%2f`
  inside a segment, a control character (also `%00`, `%0a`, a tab inside a
  segment), a fragment (a `#` anywhere in the URL, also in the query) and a URL
  that starts or ends with a blank or a control character (also after a query,
  so `.../a?b=c ` is refused). Two
  routes keep an escaped slash on purpose: the id of a CIMD profile (a URL,
  sent as one segment) and the type and the id of the next descendent of a
  service. The routes `openidm/config/<id>` (at most two names, no empty name),
  `openidm/recon/<id>` (at most one name) and `openidm/system/<system>/<type>/<id>`
  (at most three names) have a depth rule too, so that `config/a/b/c` and
  `config//x` are refused, also behind a remote proxy. The authority, the
  body and the query are not read, apart from a `#` in the query and a blank
  at the end of the URL (the guard reads the path, and the two forms of the
  whole URL that the URL parser of the request layer changes or cuts off). There is no option to switch the check
  off: it applies to `frodo.factory.generate*Api`, to `frodo.rawConfig` and to
  the REST console of the command line (a path that holds `..` or `%2f` is an
  error there now). What it does not cover: a `/` in an id of a route that has
  no row (`readScript('a/b')` asks for `scripts/a/b`, a path below the one that
  is addressed, which can be a sub-resource or another resource of the same
  tree, but never leaves it); a `?` or a `;` in an id: the first `?` starts the
  query, so the id `x?y` addresses the object `x`, NOT a path below it (a
  server may cut the path parameters off at a `;` too, so `x;y` may address `x`
  as well; how a server reads a `;` is not verified), while
  `deleteScript('x?y')`, `deleteConfigEntity('x?y')` and
  `deleteManagedObject(type, 'x?y')` are refused by the check of the delete
  function itself (see the delete entries below); a value that is not text, which is written into the
  path as text and sent (`deleteManagedObject(type, undefined)` deletes the
  object `undefined`, `deleteScript(null)` the script `null`,
  `deleteConfigEntity(undefined)` asks `/openidm/config/undefined`, an object
  is written `{}`); a blank inside a name; an empty id on a route
  without a row (the request is for the collection: `readScope('')` asks for
  `iga/governance/scope/`, which answers the list, and a delete with an empty id
  asks for the collection of its type; the per-function checks that refused an
  empty id are gone, and the guard leaves a trailing slash alone because the library
  sends requests with one on purpose), the letters that a server may fold into dots
  or slashes, and how a server reads a path (not verified). The per-function
  checks of the ids of the `delete*` functions, of the managed objects and of the
  service next descendents are gone (see the entries below): the one check of
  an id that stays outside the request layer is the one-name check that comes
  before a comparison with a list of system objects (`svcacct`, `teammember`,
  the seven internal system roles), and the id contracts that are not requests
  (the id of a file of a file set, the parts of the file of an AI agent, the
  name of a remote proxy, the id of a CIMD profile in `checkCIMDProfileId`).
  Three predicates stay that do not refuse a request but decide what a
  function leaves alone: `deleteCertificates` with `force` does not deactivate
  a certificate whose listed id is not one name, the pull of the internal roles
  tells a role whose id is not one name apart from a role whose name no file can
  have, and the type of an agent that is not one name is not used for a file or
  a URL.
  A caller that catches the error of such a function reads the refusal in the
  chain of `originalErrors` (`code`, and `rule` and `row` on the error itself;
  the type `RequestPathRefusedError` is exported from the package root as a
  type, so test `error.code === 'REQUEST_PATH_REFUSED'` and read `rule` and
  `row` through it); the first line of the message that an ops function throws
  names what it was doing, as it does for a failed request, and the refusal is
  its cause. A `url` or a `baseURL` that is not text (`frodo.factory.generateIdmApi().request({
  url })` with a `URL` object, a function, an object that has a `toString`, or an
  array) is read as the text that the request layer writes from it (once), and
  the request layer is handed that text.
- <a name="error-summaries"></a>The JSON and `util.inspect` forms of a `FrodoError` and of the `AxiosError` of
  a request made through the library changed: each is now a summary of the
  error. An `AxiosError` writes its name, message, code, status, method, URL,
  the names of the request headers (the values of the sensitive ones are
  replaced, for example `Authorization: Bearer <redacted>`), the request body,
  and a summary of the response: status, a short list of headers (a header that
  is not on the list is named and its value is `<omitted>`, a URL in a header is
  redacted) and the body, with the sensitive fields of both bodies replaced. A
  `FrodoError` writes its message, combined message, code, HTTP fields,
  transaction id and original errors the same way. `config`, `request` and
  `stack` are no longer in the JSON of an `AxiosError`, and `console.log(error)`
  no longer prints the configuration of the request: read `error.config` when
  you need it. `config`, `request` and `response` of such an error are no longer
  enumerable (`Object.keys`, a spread and `Object.assign` do not copy them) and
  are still readable by name. `getCombinedMessage()` and `toString()` are
  unchanged.
- <a name="journey-delete-error"></a>`frodo.authn.journey.deleteJourney` and `deleteJourneys`: the `error` of the
  status of a journey that could not be deleted is now a `FrodoError` that wraps
  the error of the request (message `Error deleting <realm> realm journey <id>`),
  as everywhere else in the library; it was the error of the request. Read the
  answer of the server with `getFailedResponse(error)` or `error.httpStatus`.
  `frodo.mcp` (`idm.managed.queryManagedObjects`) throws a `FrodoError` that
  wraps the error of the request in the same way.
- <a name="curlirize-auth-id"></a>The curl command that the debug option `curlirize` prints for a request whose
  body holds an `authId` shows `"authId":"<redacted>"` instead of its value; the
  option that prints secrets keeps printing it. The text of an error is cut
  after its sensitive values are replaced, so a value that the cut would end is
  replaced as a whole. The `getCombinedMessage()` of the view reads only the head
  of the text, so it takes the same time for an error that holds the same error
  many times, and it writes the `Detail:` of an answer the way the view writes a
  body; the text that `getCombinedMessage()` returns is unchanged. A text that
  looks like JSON (it starts like JSON, holds an opening brace or bracket with a
  quote after it, or holds an escaped quote or a unicode escape) is written as
  its structure when it parses and is within 64 KiB, four texts inside texts and
  the budget of the view (512 KiB for all the bodies of one view, or up to 8
  KiB; a text that the view reads twice is read once), with the values of
  sensitive names replaced whatever they are; any other text of that kind is not
  written and is replaced by `<text of N characters not written>`; a text that
  is written with HTML entities or percent escapes, and one that holds an XML
  element or an HTML field of a credential (`<password>`, `type="password"`), is
  read the same way. A text that does not look like JSON is written as before.
  The names of credentials are compared in lower case without hyphens,
  underscores and dots (`accessToken`, `access-token` and `ACCESS_TOKEN` are one
  name); the lists hold `token`, `jwt`, `pwd`, `passwd`, `pass`, `apiKey`,
  `privateKey`, `credentials` and the like (a JSON property named `token` is now
  replaced), and a name that ends in `password`, `passwd`, `pwd`, `secret`,
  `passphrase` or `credentials` is the name of a secret (`dbPassword`,
  `DB_PASSWORD`, `webhookSecret`, `bindCredentials`); the other names are
  compared exactly, with a list of compound names (`passwordConfirmation`,
  `resetToken`, `signingKey`, `otp`, `pin` and the like), so `nextPageToken` and
  `sortKey` stay visible. The names are matched by a list and an ending rule:
  they are not exhaustive. A text is read for such a name before `=`, `:` or
  `=>` (also `user[password]=...`, `user[password][confirm]=...` and
  `--password ...`), and for an XML element of such a name. The value that
  stands beside a name that is one (`{"name":"x-api-key","value":"..."}`; the
  keys that name a field are `name`, `key`, `label`, `id`, `type`, `title` and
  the like, the keys of the value are `value`, `val`, `text`, `data` and the
  like) and the member of a list after one (`["Cookie","..."]`, the flat raw
  headers of a request) are replaced, and so is the base64 text after `Basic`
  when it holds a user name and a password. A message of several lines that
  looks like JSON is one text in the combined message, as it is in `message`;
  after a line that opens JSON or markup, the lines up to the next line that
  starts with a label of the combined message (`Network error:`, `URL:`,
  `Message:` and the others) are not written. The
  password in the user info of a URL in a text goes up to the last at sign of
  its authority (which ends at a slash, `?`, `#`, a backslash, white space, a
  quote, an angle bracket or the scheme of a second URL), so a password that
  holds `, ; | ) ] } &` is replaced as a whole.
- <a name="delete-mappings-matching"></a>`frodo.idm.mapping.deleteMappings` (`src/ops/MappingOps.ts`) with `connectorId`
  and/or `moType` now deletes only the mappings that belong to them (with both,
  only the mappings that belong to both) and returns only what it deleted.
  Before, it deleted every new-style mapping, reported every legacy mapping as
  deleted, and wrote the new-style mappings back into `sync.json`; with `moType`
  alone it selected nothing. If you relied on the old behavior of deleting
  everything, call `deleteMappings` without a filter. That a mapping which
  cannot be deleted no longer stops the others is described in the entry below.
- <a name="delete-legacy-mapping"></a>`frodo.idm.mapping.deleteMapping` (`src/ops/MappingOps.ts`) of a legacy
  mapping (`sync/<name>`) now writes the `sync` configuration as it was stored,
  without the one entry. Before, it wrote only the `mappings` of the
  configuration, and wrote every remaining mapping as the library presents it:
  with an `_id` (`sync/<name>`) and a `syncAfter` that was derived from the
  order of the mappings, so a stored `syncAfter` was replaced; a null entry was
  dropped and an entry without a name got the `_id` `sync/undefined`. Now every
  other entry, and every other property of the configuration (its own `_id`
  included), is written as it was read: no `_id` is added to an entry, a stored
  `syncAfter` stays as it is (one that names the deleted mapping keeps naming
  it), and null entries and entries without a name stay where they are while
  another mapping is deleted. The function returns the deleted mapping as
  before, with the `_id` and the `syncAfter` that `readSyncMappings` gives it.
  A `sync` configuration that was already written with derived values stays as
  it is: nothing repairs it. The configuration is still read and written in two
  requests without a revision check, so a change made in between is lost.
  The other legacy mapping writes do the same, see [legacy mapping
  writes](#legacy-mapping-writes).
- <a name="agent-read-failures"></a>`agent list`, `agent export` and `agent delete -a` (`readAgents` and every
  library function that calls it) now skip an unavailable agent type only when
  its request returns HTTP 501. Other per-type request failures are collected
  and thrown in one `FrodoError` naming the failed types after all types have
  been read; previously, they were silently treated as empty lists and the
  command returned the agents from the remaining readable types.
- <a name="import-agents-failures"></a>`frodo.agent.importAgents` (`src/ops/AgentOps.ts`) now treats an agent type
  that answers HTTP 501 as a failed agent, like any other failure. It used to
  skip such an agent without a word: it was neither imported nor reported. After
  every agent was tried, the function now throws one `FrodoError` that carries
  one nested error per failed agent, naming the agent and its type; with the new
  optional `resultCallback` argument, each failed agent is passed to the
  callback and nothing is thrown. A file with such an agent that imported
  without an error before now ends with one: take the agent out of the file, or
  pass a callback and decide what to do with that error.
- <a name="import-agent-groups-failures"></a>`frodo.agent.importAgentGroups` (`src/ops/AgentOps.ts`) now treats an agent
  group type that answers HTTP 501 as a failed agent group, like any other
  failure, as `importAgents` does for agents. It used to skip such a group
  without a word: it was neither imported nor reported. After every group was
  tried, the function now throws one `FrodoError` that carries one nested error
  per failed group, naming the group and its type; with the optional
  `resultCallback` argument, each failed group is passed to the callback and
  nothing is thrown. A file with such a group that imported without an error
  before now ends with one: take the group out of the file, or pass a callback
  and decide what to do with that error.
- <a name="import-idm-config-entities"></a>`frodo.idm.config.importConfigEntities` (`src/ops/IdmConfigOps.ts`) now tries
  every entity. Without a `resultCallback` it used to stop at the first entity
  that failed, so the entities after it were not written. It now writes the
  others and, after every entity was tried, throws one `FrodoError` (`Error
  importing idm config entities`) that carries one nested error per failed
  entity (`Error importing idm config entity <id>`). The error that a
  `resultCallback` receives for a failed entity is that same error, with the
  former one (`Error updating config entity <id>`, or the invalid script hook
  error) nested in it; a failed entity is still not part of the result. A
  protected entity that PingOne Advanced Identity Cloud refuses (HTTP 403) is
  still skipped without a word for the caller; the debug output now names it
  and the request. A callback that throws for a successful entity is no longer
  called a second time with its own exception: the exception now propagates.
  `importSubConfigEntity` and `removeSubConfigEntity` call it, so their error
  chain has one more nested level.
- <a name="save-file-errors"></a>`frodo.utils.saveTextToFile` and `frodo.utils.saveJsonToFile`
  (`src/utils/ExportImportUtils.ts`) now return `void` on success instead of
  `true`. Directory-creation and file-write failures throw a `FrodoError`
  naming the file and carrying the original error, rather than printing an
  error and returning `false`. Callers that ignored the result now receive a
  thrown `FrodoError` where they previously received only a printed message
  and no exception. TypeScript callers that test the result no longer compile
  because the functions return `void`. Replace boolean-result checks with
  `try`/`catch`; callers are responsible for reporting or collecting the
  failure. The `ERROR - can't save <file>` line is no longer printed through
  the print handler, so the caller prints the thrown error once.
  `frodo.utils.saveToFile` propagates the same error.
- <a name="save-functions-keep-objects"></a>`frodo.utils.saveJsonToFile` and `frodo.utils.saveToFile` no longer change the
  object they are given. Writing the file used to add the `meta` header to the
  object and to delete `_rev` and the ten modified properties (`lastModifiedBy`,
  `lastModifiedDate`, `modified`, `modifiedDate`, `lastChangeDate`,
  `lastChangedBy`, `lastChanged`, `createdBy`, `creationDate`, `createdDate`)
  from it at every depth, as a side effect. The file is now written from the
  object as it is, and the object is as it was before the call. For data that is
  plain JSON the file is the one it was, with these exceptions. An object that is
  saved more than once used to keep the `meta` header of its first save, so the
  second file had the same `exportDate`; every file now gets a header of its own.
  A later save of the same object that asks to keep `_rev` or the modified
  properties now writes them (the first save had removed them from the object,
  so the second file lacked them). The keys that are left out are now also left
  out of what a `toJSON` method or a getter returns (they were kept there), and
  a frozen object can be saved (it used to fail when a key had to be added or
  removed). Code that used the object after saving it and relied on the removal
  has to remove the keys itself, exact names only:
  `frodo.utils.json.deleteDeepByKey(object, key, true)` for each key (without
  `true` it also removes every key that merely contains the name).
  Code that relied on the added `meta` calls `frodo.utils.getMetadata()`.
- <a name="delete-mappings-errors"></a>`frodo.idm.mapping.deleteMappings` (`src/ops/MappingOps.ts`) now tries every
  mapping. A mapping that cannot be deleted no longer stops the others: after
  all of them were tried, the function throws one `FrodoError` that carries one
  nested error per failed mapping, naming it. It used to throw at the first
  failure and leave the later mappings in place, and it reported neither the
  ones already deleted nor the ones it never reached.
- <a name="journey-import-validation"></a>`frodo.authn.journey.importJourney`, `importJourneys` and
  `frodo.config.importFullConfiguration` now validate journeys before writing
  them. Structural errors (missing node definition, node ID mismatch, missing
  connection target, missing entry node or missing Page Node inner node) reject
  the import; warnings are only reported. `importJourneys` validates the whole
  batch first, so one invalid journey rejects the batch rather than importing a
  subset; for full configuration import, the whole journeys section is
  rejected. To keep the previous behavior, pass `validate: false` in
  `TreeImportOptions`, or `validateJourneys: false` in `FullImportOptions`.
  Exports are unaffected: they report findings as warnings and never block.
- [`frodo.authn.journey.validateJourneys(journeyIds?, journeysExport?)`](https://rockcarver.github.io/frodo-lib/types/Reference.Journey.html#validatejourneys)
  validates journeys from the tenant or from a multi-journey export.
- <a name="journey-import-results"></a>`frodo.authn.journey.importJourneys` (`src/ops/JourneyOps.ts`) with a result
  callback no longer rejects the whole batch for an invalid journey or a
  missing dependency. Every journey is an item: the callback gets an imported
  journey as the journey and a failed one as an error that names it, as it
  happens, and the function returns the journeys that were imported. A journey
  that has validation errors, a journey that needs a journey that is neither
  installed nor in the import data, and a journey that needs a journey of the
  batch that failed are reported as failed and are not written; every other
  journey is imported, in the order of its dependencies. Without a callback
  nothing changes: the batch is validated and its dependencies are resolved
  before any journey is written, and a validation error or a missing dependency
  rejects the batch. `frodo.config.importFullConfiguration` imports its journeys
  section this way when it is given a result callback (an invalid journey is
  reported to the callback and no longer rejects the section), and as before
  when it is not.
- <a name="missing-scope-fails"></a>A credential that lacks a scope an operation needs (an `InsufficientScopeError`
  anywhere in the error chain) is now a failed item, no longer skipped. The
  shared result helper (`getResult` in `src/utils/ExportImportUtils.ts`) used to
  treat it like the answer "This operation is not available in PingOne Advanced
  Identity Cloud." (HTTP 403): the item was left out of the result without a
  word, nothing was reported to a result callback and nothing was thrown. It now
  fails like any other item. With a result callback, the callback gets an error
  that names the item, with the `InsufficientScopeError` as its cause, and the
  run goes on; without one, the function throws that error at the first such
  item, as it does for every other failure. This reaches every function that
  reports its items through the helper, among them
  `frodo.config.exportFullConfiguration` and `importFullConfiguration`,
  `frodo.am.config.exportAmConfigEntities` and `importAmConfigEntities`,
  `frodo.idm.config.exportConfigEntities`, `frodo.authn.journey.exportJourneys`
  and `importJourneys`, `frodo.script.exportScripts` and the bulk deletes and
  imports of IGA objects. A full configuration export with a credential that
  lacks the scope of one section therefore throws (or, with a callback, reports
  that section as failed) where it used to return the other sections without
  it. The error of the failed item carries the code `INSUFFICIENT_SCOPE`
  (`FrodoError.code`), and so does the `InsufficientScopeError` nested in it, so
  a caller can recognise the condition without parsing the message. The
  answer "not available in PingOne Advanced Identity Cloud" is unchanged, it is
  still skipped without being reported; a debug message now names the skipped
  operation and the request.
- <a name="promote-configuration"></a>`frodo.cloud.env.promotion`: `promoteConfiguration` now sends its request to
  the promotion endpoint (it used to post to the lock endpoint, so it never
  promoted anything). `lockEnvironment` and `unlockEnvironment` return a
  `LockStatus` (the `LockResponse` type is gone) and can wait for the lock to
  finish (`wait`, `pollInterval`, `timeout`); the `promotionId` of
  `unlockEnvironment` is optional and read from the lock status when left out.
  `promoteConfiguration` and `rollbackPromotion` take the same three optional
  arguments after the config. A wait that fails or times out throws a
  `FrodoError` that carries the original error. In the types, `PromotionStatus`
  is now the union of status names; the former object type is
  `PromotionStatusResponse`.
- <a name="promotion-waits-join"></a>`frodo.cloud.env.promotion` and `frodo.cloud.startup`: a call that waits now
  reads the status first. `lockEnvironment`, `unlockEnvironment` and
  `applyUpdates` with `wait` set join an operation that is already under way
  instead of requesting it again: a lock that is locking or locked, an unlock
  that is unlocking or unlocked, a restart that is restarting. The end state is
  the same. `lockEnvironment` then returns the status of the lock that is held,
  in the same shape as a lock of your own and with its `promotionId`; that lock
  may belong to another promotion, so do not assume that you own it.
  `unlockEnvironment` without a `promotionId` still throws when the environment
  holds no lock; pass the id to unlock an environment that may already be
  unlocked. `promoteConfiguration` and `rollbackPromotion` with `wait` set never
  join: when the promotion status is `RUNNING` (a dry run, a real promotion or a
  rollback: the status does not tell them apart while they run) they throw a
  `FrodoError` that names the running operation (status, type, promotion id and
  message), says that nothing was started and sends no request. Every other
  status sends the request and waits as before. Without `wait` none of the five
  functions reads anything first (apart from the read for the promotion id of an
  unlock without an id, which decides nothing) and the request goes out as
  before, so the tenant decides; `applyUpdates` without `wait` still fails
  (returns `false`) while a restart is under way. A status that cannot be read
  first does not end the call: the request is sent as it was before the check. A
  lock or unlock that ends in an error now throws a `FrodoError` whose cause
  carries the text of the status (it carried no cause). This holds without
  `wait` too: when the tenant answers the request itself with the result
  `error`, `lockEnvironment` and `unlockEnvironment` used to return that status
  and now throw, so a caller that tested `result === 'error'` after a call
  without `wait` has to catch the `FrodoError` instead. The standalone
  `applyUpdates` in `StartupOps` takes the optional `pollInterval` and
  `initialDelay`, in milliseconds. The shared helper `waitForUpdate` (not on the
  `frodo` facade) uses the answer of its `initiateUpdate` as the first status:
  complete ends the wait without a check, and fails the call when it also says
  error. Without `wait` an answer that says error fails the call, complete or
  not. With `wait` an answer that says error but not complete is no end: the
  checks go on and the last one decides. An `initiateUpdate` that answers
  nothing counts as not complete.
- <a name="delete-and-export-try-all"></a>`frodo.saml2.entityProvider.deleteSaml2Providers` and `frodo.server.exportServers`
  now try every provider or server before they fail. When any of them fails,
  they still reject with one `FrodoError`, but its `originalErrors` now hold
  one nested error per failed provider or server, each naming its provider
  (entity id) or server (url and id), where the first failure used to end the
  call and the rest were never attempted. `exportServers` returns nothing when
  a server fails, as before; `deleteSaml2Providers` has deleted every provider
  that could be deleted by the time it rejects. The message of the error from
  `exportServers` for a failed server is now `Error exporting servers`; it was
  `Error reading servers`.
- <a name="connector-read-ids"></a>`frodo.idm.connector.readConnectors`, `exportConnectors` and
  `deleteConnectors` now leave out configurations whose id does not start with
  `provisioner.openicf/`, such as `provisioner.openicf.connectorinfoprovider`.
  Before, an export held that configuration under the key "undefined" and
  `deleteConnectors` deleted it (#973).
- <a name="mcp-result-callback"></a>The MCP tool runtime (`createToolRuntime`, `frodo.mcp.createService`) passes a
  collecting result callback to every function of the facade that takes a
  `resultCallback`, and its capability descriptors no longer list that
  parameter (it was listed for those that had no `excludeParameters` entry,
  and as a required parameter for `config.exportFullConfiguration` and
  `config.importFullConfiguration`). An MCP caller cannot send a function, so
  since a missing scope is a failed item a bulk call with a scope-limited
  credential used to end with the one error of the first failed item. The tool
  result of a call in which no item failed is unchanged. When at least one
  item failed, the result also has `partial: true` and `itemResults`
  (`succeededCount`, `failedCount`, `failures` with `message`, `code` such as
  `INSUFFICIENT_SCOPE` and `item`, `omittedFailureCount` and a `summary`; at most
  50 failures of at most 1000 characters are listed, without stack and with
  credentials replaced), and `data` holds what the function returned for the
  other items. For a write (an import, a delete) this means that the items that
  can be written are written and the ones that cannot are reported, where the
  functions without a callback reject the batch or stop at the first failed
  item (`importJourneys` validates the whole batch first, `importFullConfiguration`
  stops at the first failed section). A call whose list read fails still
  returns an error. A named-argument call that sends `resultCallback` to a
  capability that takes it as its last parameter is rejected as an unknown
  argument. A host that calls the runtime in process and puts a function at the
  position of the callback keeps it.
- <a name="mcp-list-completeness"></a>The MCP tool runtime (`createToolRuntime`, `frodo.mcp.createService`) now
  says in the first fields of a result whether a list or search result is
  complete (a decision in
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0025-a-result-that-was-cut-says-so-in-the-first-fields-of-the-result.md,
  a result that was cut says so in the first fields). The result of a list or
  search capability has `truncated`, `returned` and `total` before `data`;
  when `truncated` is `true` it also has `nextPageOffset` (an array result) or
  `nextPageToken` (a result that the platform pages, such as `cloud.log.fetch`
  or `idm.system.querySystemObjects`) and a `warning`. `truncated` is `true`
  whenever items remain beyond `data`: the runtime cut the array to its size
  budget or its item ceiling, the caller asked for a page, or the platform
  returned a cookie. `total` is `null` when the platform does not say.
  `cloud.log.tail`, a live cursor, has `returned` and `nextPageToken` and no
  `truncated`. `cloud.log.searchEvents`, which stops at its own `maxEvents`
  limit (it reads whole pages, so it can return more than its limit; the
  warning says so), returns a plain array and is `truncated` with a `total` of
  `null` when it returns as many items as its limit (it may have left more).
  `role.readInternalRoles` and `role.queryInternalRoles` read every role (see
  the entry on internal roles at the end of this list), so the capability has no
  limit of its own and its result is not marked as cut by one. The limits that
  every list result has still apply: the runtime returns at most 1000 items per
  response and keeps within its size budget, so a result of more than 1000 roles
  is `truncated: true` with the real `total` and a `nextPageOffset`, and the
  caller reads on from there.
  `cloud.log.searchEvents` counts its limit
  before it removes duplicate events (`dedupeByTransactionId`, on unless it is
  `false`), so with deduplication a count below the limit proves nothing: the
  result then has `returned` and a `warning` that says so, and no `truncated`
  and no `total` (unless the runtime cut the response itself), and
  `metadata.pagination` has no `totalCount` either, also on the last page of an
  offset read; the warning says not to count the result and not to use
  `returned` as a total, and that `dedupeByTransactionId: false` makes the
  next result say whether the limit was reached.
  `idm.managed.queryManagedObjects` now takes `pageToken` as the cookie of its
  one-page query (it ignored it), so its `nextPageToken` can be passed back.
  `frodo.idm.system.querySystemObjects` and `queryAllSystemObjectIds` now
  encode the characters of a paged-results cookie that are not safe in a query
  string (`+`, `/`, `=`, `&`, a `%` that starts no escape) and add the cookie
  to the request after the URL is formatted; a cookie that IDM has already
  percent-encoded is sent as it came, so the next page of a connector query is
  the same request as before. Before, any other cookie was written into the URL
  as it was, and could end the walk or add a parameter to the request.
  `data` is unchanged, and a result that is not a list, or that the runtime
  cannot read as one, has none of the fields. Before, a cut was reported only
  in `metadata.pagination`. What else changes: the text of
  `metadata.pagination.warning` (the new `warning` has the same text);
  `metadata.pagination.isPartial` is `false` for an array that holds exactly
  the item ceiling and was not cut (it was `true`); a result that the platform
  pages reports `isPartial: true` and `hasMore: true` in `metadata.pagination`
  when it carries a cookie (it was always `false`); `frodo_find_capabilities`
  adds `executionTruncated: true` and a different `nextAction` when the
  capability that it ran returned a cut result (the `nextAction` also says what
  to read when `total` is `null`); `frodo_describe_capability` returns a
  `paging` block for list and search capabilities; and the descriptions of
  `frodo_dispatch_read_only` and of the list and search capabilities name the
  fields; the description of `frodo_find_capabilities` says to read on when the
  answer has `executionTruncated`. (These two tools were called
  `frodo_find_skills` and `frodo_describe_skill` when this change was made; see
  the entry on the capability names below.)
- <a name="delete-trusted-jwt-issuer"></a>`frodo.oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer`
  (`src/ops/OAuth2TrustedJwtIssuerOps.ts`) now rejects with a `FrodoError`
  that names the realm and the issuer and carries the original error. Before,
  a failed delete rejected with the raw request error, because the call was not
  awaited inside its `try`. A caller that reads `error.response` of the
  rejection reads `error.httpStatus` (or `error.originalErrors[0].response`)
  now; `isNotFoundError` accepts both. The nested errors of a failed
  `deleteOAuth2TrustedJwtIssuers` are `FrodoError`s that name the issuer in the
  same way.
- <a name="import-issuer-once"></a>`frodo.config.importFullConfiguration` writes a trusted JWT issuer once. An
  issuer that an export holds under both `realm.<realm>.agent` and
  `realm.<realm>.trustedJwtIssuer` (every export of a full configuration since
  4.0.0) used to be written twice, the second write winning, and a failure was
  reported twice. It is now written once from the `trustedJwtIssuer` copy, and
  an issuer that only the `agent` section holds is written through the issuer
  module. Nothing is lost: an export of any earlier layout (issuers under
  `agent`, under `trustedJwtIssuer`, or under both) still imports completely.
  If the two copies differ, the `trustedJwtIssuer` copy is the one that is
  imported, as it was in effect before; an edit made only to the `agent` copy
  is ignored. The Agents step of the import is skipped when the `agent` section
  held nothing but issuers.
- <a name="issuers-from-agent-section"></a>`frodo.oauth2oidc.issuer.importOAuth2TrustedJwtIssuer`,
  `importFirstOAuth2TrustedJwtIssuer` and `importOAuth2TrustedJwtIssuers` also
  read the trusted JWT issuers of the `agent` section of the import data, so an
  `agent export` file of the 4.x line that holds issuers imports through the
  module (the copy in the `trustedJwtIssuer` section wins if both have the same
  id). Their `importData` type is now `OAuth2TrustedJwtIssuerImportData`.
- <a name="issuer-objects-unchanged"></a>The functions of `frodo.oauth2oidc.issuer` no longer modify the objects they
  are given. The imports used to delete `_provider` and `_rev` from the issuer
  objects in the `importData` of the caller, `updateOAuth2TrustedJwtIssuer` and
  `putOAuth2TrustedJwtIssuer` (api layer) from the object they wrote, and the
  retry after "Invalid attribute specified." from its attributes; they work on
  copies now. That retry also names the attributes it removes in one warning (it
  used to say so only in verbose or debug mode). It judges the top-level
  attributes of the issuer, the level at which the server lists the valid ones: it
  leaves out only the ones that the server does not list (never `_id` or
  `_type`) and sends the copy once more. It used to take the members of every
  attribute for attributes, so that it removed `value` and `inherited` of the
  wrapped attributes and `_type.name`, left the unknown attribute in place and
  could not succeed; it no longer takes the elements of an array
  (`allowedSubjects`) for attributes either. When none of the top-level
  attributes is unknown, nothing is sent a second time and the error says which
  attributes the server accepts.
- <a name="log-api-rate-limits"></a>`frodo.cloud.log`: the Log API is throttled (Ping documents a limit per
  environment, shared by everything that reads its logs, and the answers report
  it in the `X-RateLimit-*` headers), and the functions now say so.
  `tail` and `fetch` return `rateLimit` (`limit`, `remaining`, `resetAt`, in
  milliseconds since 1970) in their page, and so does the tail stream
  (`createLogTailStream().rateLimit`, updated by every poll). A request
  that the API rejects with 429 ends `tail`, `fetch`, `getLogSources` and
  `searchEvents` with a `FrodoError` that has the code `LOG_API_RATE_LIMITED`
  (before, the cause was not recognisable without reading its status) and, if
  the answer carried the headers, `rateLimit`; a caller that keeps a table of
  hints by `FrodoError.code` needs a row for it. `tail` no longer waits and
  sends the request again when the 429 carries `Retry-After`: it returns the
  error at once, and the caller waits until `error.rateLimit.resetAt`.
  `fetch` and `getLogSources` still wait for the end of the window and send the
  request once more, and now also do so where the answer has no `Retry-After`
  but carries `X-RateLimit-Reset`. `searchEvents` no longer waits one second
  between two requests: it spreads the requests it may use over the time left in
  the window, using at most half of the limit that the API reports unless the new
  last parameter `rateLimitShare` (greater than 0, at most 1) says otherwise, so
  a long search on an environment with a limit of 60 per minute takes up to twice
  as long as before and leaves the rest to a running tail. The types of the
  results of `tail` and `fetch` are now `LogEventsPage`
  (`PagedResult<LogEventSkeleton>` plus the optional `rateLimit`).
- <a name="generic-agents-without-issuers"></a>`frodo.agent.readAgentTypes`, `readAgents`, `readAgent`, `exportAgents`,
  `exportAgent`, `deleteAgents` and `deleteAgent` (`src/ops/AgentOps.ts`, realm
  level) no longer list, return, export, delete or find agents of the types
  `TrustedJwtIssuer` and `CIMDProfile`, as they never did for `OAuth2Client`.
  Every agent type that has a module of its own is now handled by that module
  alone: trusted JWT issuers by `frodo.oauth2oidc.issuer`
  (`readOAuth2TrustedJwtIssuers`, `exportOAuth2TrustedJwtIssuers`,
  `deleteOAuth2TrustedJwtIssuers`, `importOAuth2TrustedJwtIssuers` and the
  single-issuer functions) and CIMD profiles by `frodo.oauth2oidc.cimd`
  (`readCIMDProfiles`, `exportCIMDProfiles`, `deleteCIMDProfiles`,
  `importCIMDProfiles` and the single-profile functions).
  Before, the generic functions handled every agent type that a realm lists
  except `OAuth2Client`, so an issuer, and a profile of a realm that offers the
  type, was part of their results. Two consequences: `readAgent(id)` and
  `exportAgent(id)` of an issuer or a profile now fail with "not found", and
  `deleteAgents` no longer deletes issuers (they are trust anchors) or profiles;
  use the module to delete them. `readAgentByTypeAndId`, `importAgent` and
  `importAgents` still accept both types. The list of types that have a module
  of their own is the constant `AGENT_TYPES_WITH_OWN_MODULE` in
  `src/ops/AgentOps.ts`. frodo-cli's `agent list`, `agent describe`, `agent
  export` and `agent delete -a` are built on these functions: they stop
  carrying issuers and profiles when the CLI moves to a library version with
  this change, which it does together with its own commands for the two types
  and its own migration entry.
- <a name="export-trusted-jwt-issuers"></a>`frodo.config.exportFullConfiguration` no longer writes trusted JWT issuers
  to `realm.<realm>.agent` (since 4.0.0 it wrote them there as well as to
  `realm.<realm>.trustedJwtIssuer`): they are in `realm.<realm>.trustedJwtIssuer`
  only, the layout of 3.x. It writes CIMD profiles to `realm.<realm>.cimdProfile`
  instead of `realm.<realm>.agent`, and leaves that key out for a realm that has
  no profile or does not offer the type, so an export of such a realm is
  unchanged. `importFullConfiguration` reads both layouts and writes each issuer
  and each profile once, through the module of its type (the profiles as the
  last step of the realm): an export made by an earlier version, with the
  objects in the `agent` section, imports completely, and if both sections hold
  an object with the same id the copy of the module's own section is the one
  written. A realm that does not offer CIMD profiles skips them with one
  warning. An export made by this version is read by an earlier version except
  for its CIMD profiles: that version does not know the key and skips them
  without a message.
- <a name="generic-agents-without-ai-agents"></a>`frodo.agent.readAgentTypes`, `readAgents`, `readAgent`, `exportAgents`,
  `exportAgent`, `deleteAgents` and `deleteAgent` (`src/ops/AgentOps.ts`, realm
  level) no longer list, return, export, delete or find agents of the type
  `AIAgent`, as they do not for the other types that have a module of their own
  (the two entries above). AI agents are handled by the AI agent functions of
  `frodo.agent` alone: `readAIAgents`, `exportAIAgents`, `deleteAIAgents`,
  `importAIAgents`, the single-agent functions (`readAIAgent`, `createAIAgent`,
  `updateAIAgent`, `deleteAIAgent`, `exportAIAgent`, `importAIAgent`) and the
  file-set functions `pullAiAgentsConfig` and `pushAiAgentsConfig`. Two
  consequences: `readAgent(id)`, `exportAgent(id)` and `deleteAgent(id)` of an AI
  agent now fail with "not found", and `deleteAgents` no longer deletes AI
  agents; use `deleteAIAgents`. `readAgentTypes` no longer lists `AIAgent`.
  `readAgentByTypeAndId`, `importAgent` and `importAgents` still accept the
  type, so an agent export file of the earlier layout keeps importing. The type
  is on the constant `AGENT_TYPES_WITH_OWN_MODULE` in `src/ops/AgentOps.ts`, and
  its requests are in the new `src/api/AIAgentApi.ts` (the requests themselves
  are unchanged). One more change in the AI agent functions: `readAIAgents`, and
  with it `exportAIAgents` and `deleteAIAgents`, read the list in one page and
  throw an error for an answer that is not a page of AI agents or says it is
  cut (a paged results cookie, or more results remaining), where they returned
  the first page before; `deleteAIAgents` then deletes nothing.
- <a name="export-ai-agents"></a>`frodo.config.exportFullConfiguration` writes AI agents to
  `realm.<realm>.aiAgent` and no longer to `realm.<realm>.agent` (the section
  held them with every other agent type before). They are the objects of Access
  Management as before, without identity and privileges. The key is left out for
  a realm that has no AI agent, does not offer the type, or answers HTTP 501 to
  its list (the feature is not enabled there), so an export of such a realm is
  unchanged. Any other failure of the list, an answer that is not a page of AI
  agents and a page that says it is cut are an error of the AI agent step of the
  export, which leaves the key out and exports the rest of the realm.
  `frodo.config.importFullConfiguration` reads both places and writes
  each AI agent once, through the AI agent import: an export made by an earlier
  version, with the AI agents in the `agent` section, imports completely (the
  AI agent import looks for the agent before it writes it, so an old export
  sends at least one read more for each AI agent; on Cloud and ForgeOps, an
  agent that already exists in the target and has an identity there has that
  identity and its privileges read as well, and a read that fails for another
  reason than "not found" fails that agent); if both sections hold an AI agent
  with the same id, the copy of `aiAgent` is the one written. An export made by
  this version is read by an earlier version that does not know the key
  `aiAgent` except for its AI agents, which that version skips without a
  message.
- <a name="generic-agents-without-publishers"></a>**Breaking: the generic agent functions no longer handle software
  publishers.** `frodo.agent.readAgentTypes`, `readAgents`, `readAgent`,
  `exportAgents`, `exportAgent`, `deleteAgents` and `deleteAgent` (realm level)
  no longer list, return, export, delete or find agents of the type
  `SoftwarePublisher`: `readAgent(id)`, `exportAgent(id)` and `deleteAgent(id)`
  of a publisher now fail with "not found", `deleteAgents` deletes no publisher
  and `readAgentTypes` no longer lists the type. Software publishers are handled
  by the new module `frodo.oauth2oidc.publisher` (`isSoftwarePublisherAvailable`,
  `readSoftwarePublishers`, `readSoftwarePublisher`, `deleteSoftwarePublishers`,
  `deleteSoftwarePublisher`, `exportSoftwarePublishers`,
  `exportSoftwarePublisher`, `importSoftwarePublishers`,
  `importSoftwarePublisher`), as
  [core 0022](decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md)
  requires. A program that asked `readAgentTypes` whether a realm offers the
  type, or that took the publishers from `readAgents`, would now find none and
  must call the module. `readAgentByTypeAndId`, `importAgent` and `importAgents`
  still accept the type, so an agent export made by an earlier version, with
  publishers in it, imports as before; the import functions of the new module
  read such a file as well. `frodo.agent.pullSoftwarePublishersConfig` and
  `pushSoftwarePublishersConfig` are not changed.
- <a name="export-software-publishers"></a>`frodo.config.exportFullConfiguration` writes software publishers to
  `realm.<realm>.softwarePublisher` and no longer to `realm.<realm>.agent`. The
  objects are the same. The key is left out for a realm that has no publisher or
  does not offer the type, so an export of such a realm is unchanged.
  `frodo.config.importFullConfiguration` reads both places and writes each
  publisher once: an export made by an earlier version, with the publishers in
  the `agent` section, imports completely, and if both sections hold a publisher
  with the same id the copy of `softwarePublisher` is the one written. An export
  made by this version that is imported by an earlier version loses its
  publishers without a message, because that version does not know the key.
- <a name="soap-sts-agent"></a>`frodo.agent.readAgentTypes`, `readAgents`, `readAgent`, `exportAgents`,
  `exportAgent`, `deleteAgents` and `deleteAgent` decide whether to leave out
  the Soap STS agent (`SoapSTSAgent`, a classic-only type) from the deployment
  type of the state they are called with, at the time of the call. The facade
  used to add the type to one list shared by the whole process, once for every
  facade created for a deployment other than classic, so the answer for a state
  depended on which other facades existed and when. A classic state now never
  leaves the type out, a state of any other deployment type always does.
- <a name="placeholder-values-per-state"></a>`state.setEnv`, `setEnvs`, `getEnv` and `getEnvs`, the values that replace the
  `${NAME}` placeholders of the configuration a state reads and writes, belong to
  the state. States that did not bring a map of their own used to share one, so a
  value set through one state was seen through every other state, through states
  created later and through the same state after `reset()`. Each state now has a
  map of its own: `createInstance` copies the `env` it is given, and `reset()`
  empties the map. Code that set the values on one state and relied on another
  instance seeing them sets them on that instance, for example
  `frodo.createInstance({ host, env })`.
- <a name="script-type-export-failures"></a>`frodo.scriptType.exportScriptTypes` (`src/ops/ScriptTypeOps.ts`) now treats
  a script type whose engine configuration or context cannot be read as a
  failed script type. A missing engine configuration (HTTP 404) is still not a
  failure, but a 404 of the context is. It used to print a line (`Unable to get
  engine configuration for script type '<id>': ...`, or `... context ...`) and
  export the script type without the part it could not read. After every script
  type was tried, the function now throws one `FrodoError` (`Error exporting
  scriptTypes`) that carries one nested error per failed script type (`Error
  exporting script type <id>`, with the failed reads nested in it); a failed
  script type is not in the export. With the new optional `resultCallback`
  argument each failed script type is passed to the callback instead, nothing
  is thrown, and the script types that could be read are exported. In a full
  export (`frodo.config.exportFullConfiguration`) with a result callback, the
  failed script type is reported as an error of its own and the others are
  kept; without one the script types section fails with one error
  (`Error Exporting Script Types`). A full export of a tenant whose script
  type could not be read used to print a line and keep it incomplete.
- <a name="import-first-item"></a>`frodo.app.importFirstApplication` and
  `frodo.role.importFirstInternalRole` import the first application or
  role of the import data only, as their names say. The two facade methods
  called `importApplications` and `importInternalRoles` and so imported every
  item of the data, although the functions of the same name in
  `src/ops/ApplicationOps.ts` and `src/ops/InternalRoleOps.ts` always imported
  the first one. The methods still return an array, now with the one imported
  item in it. Callers that relied on the old behaviour call
  `frodo.app.importApplications` or
  `frodo.role.importInternalRoles`. The commands `frodo app import -f`
  and `frodo role import -f` of frodo-cli import the first item of their file
  with these methods, so they import one item once they use a library with this
  change.
- <a name="merge-deep"></a>`frodo.utils.json.mergeDeep` (`src/utils/JsonUtils.ts`, also the MCP
  capability `utils.json.mergeDeep` and every library function that merges
  with it) no longer throws or drops a value when the two values of a key are
  of different types: the value of the second object replaces the value of the
  first, whatever the type of either. Before, a number, string or `true` that
  an object or an array with at least one key replaced threw a `TypeError` (an
  empty object or array left the value as it was, without an error), a `null`
  that replaced a value that is not falsy threw one too, a null or undefined
  second argument threw (when the first argument was not falsy), and an object
  or an array that replaced `0`, `''`, `false`, `null` or `undefined` was
  dropped without an error, as was a `null` that replaced `0`, `''`, `false`
  or `undefined`. Now an array replaces an object and an object replaces an
  array (the old result was an array or an object with the keys of both), a
  second argument that is not an object changes nothing, an object without
  prototype or a JSON key named `hasOwnProperty` no longer throws, and an
  object that replaces a function is no longer merged onto the function. The
  key `__proto__` is no longer copied (it used to replace the prototype of the
  result). A `Date`, `RegExp`, `Error`, `Map`, `Set`, `WeakMap`, `WeakSet`,
  `Promise`, `ArrayBuffer`, typed array, `DataView`, `Buffer` or boxed
  primitive is a value, not a bag of keys: it replaces the other value and is
  replaced by it (it used to take the keys of a plain object over it, and to
  be left as it was when it came from the second object). A class instance of
  the first object is never changed: the value of the second object replaces
  it, whatever its class, a plain object and an instance of the same class
  included (it used to be merged into it, key by key; two `URLSearchParams`
  used to leave the first and lose the second). So code that merged into an
  `AxiosHeaders` instance, for example `mergeDeep(config, { headers })` with
  an `AxiosHeaders` instance in `config.headers`, now gets the value of the
  second object in place of the instance (here the plain `headers`) and has to
  use the `set` method of the instance; the library does that itself for the
  `config.headers` of
  `frodo.oauth2oidc.endpoint.accessTokenRfc7523AuthZGrant`, which keeps the
  headers of the caller as before. What does not change: a class instance in
  the second object merges its own enumerable string keys into a plain object
  of the first (an `AxiosHeaders` instance into the default headers of a
  factory request), the first object is changed and returned, arrays merge by
  index, a falsy first argument is returned as it is, the values of the second
  object are shared and not copied, and a first argument that is truthy and
  not an object, a frozen first object and a property that has only a getter
  still throw a `TypeError`. Visible through the factory: a `proxy` object in
  the `requestOverride` of `frodo.factory.generateAmApi` and the other
  `generate*Api` methods now takes effect (it was dropped over the default
  `proxy: false`), `proxy: null` now becomes `null` (it was dropped; axios
  leaves its own proxy lookup on for `null` and switches it off for `false`),
  and an `httpsAgent` or `httpAgent` override replaces the default agent of
  that instance whatever it is: an `Agent` instance of any class, the class of
  the shared default agent included (it threw before), or a plain object (it
  was merged key by key into the shared default agent, which changed that
  agent for every later request of the process). A caller that relied on one
  of the errors has to check the values first; such callers cannot be counted
  from here.
- <a name="read-features"></a>**`frodo.cloud.feature.readFeatures` lists the features of both frameworks
  and returns `{ rows, outcomes }`, not an array; it throws when no source can
  be read, and it no longer keeps the list in the state.** The features of the
  environment (`remote-mcp`, and the others of `GET /environment/feature`) and
  the tenant-configuration features of IDM (`GET /openidm/feature`) are two
  lists with no id in common, and the function read the older route
  `GET /feature` only (it answered the same entries as the environment route on
  the tenant where this was measured). It now reads both lists: every call makes
  two requests, and nothing is kept between calls (before, the list of one
  request was kept per state). `rows` holds one row per feature,
  `{ id, source, status, installedVersion, availableVersions }`, with `source`
  `idm` or `cloud`; an IDM row has no `status` (the IDM list has none, and the
  library does not make one up: read `installedVersion`), a cloud row has the
  `status` in the words of the platform. `outcomes` says for each source
  whether it was read: `ok`, `not-applicable` with the reason (the credential
  lacks the scope that the source needs; it is found out before a request is
  sent, so no request goes out), or `failed` with the reason and the error. A
  source that was not read is never an empty list, and a refused read is never
  hidden: when no source could be read the call throws a `FrodoError` (before,
  it returned an empty list, so a caller could not tell a tenant without
  features from a credential that may not read them), and its code is
  `INSUFFICIENT_SCOPE` when every source lacked its scope. A caller that used
  the array reads the rows with `source: 'cloud'`, under `id` (it was `_id`).
  New: `readFeature`, `installFeature` and `uninstallFeature` of
  `frodo.cloud.feature` (an IDM install cannot be undone, so an uninstall of an
  IDM feature is refused with an error; an id that both sources list needs the
  `source` argument), and `readEnvFeatures`, `readEnvFeature`,
  `installEnvFeature` and `uninstallEnvFeature` of `frodo.cloud.env`. The
  install and the uninstall of an environment feature answer 409
  while the platform is busy or when the feature already is in the wanted state;
  the library returns that as an `outcome` (`in-progress`, `already-installed`,
  `already-uninstalled`) when the whole text is one of the documented ones (case,
  blanks around it and one full stop at its end are ignored; a text with another
  word, or with a negation, is not one of them), and throws for any other 409
  text. Any HTTP 2xx answer that does not say
  `success` false is `accepted`, and only the option `wait` (the status of the
  feature) proves the new status; `wait` has a `timeout` (default 20 minutes,
  at most 2147483647 ms), an `interval` (default 5 seconds) and an `AbortSignal`
  named `signal`. The scopes of the features API (`fr:idc:feature:read`,
  `fr:idc:feature:*`) are now in the list of available scopes and in the default
  scopes of a service account. A service account that was created without
  `fr:idc:feature:*` is refused the scope by the platform at login; the library
  asks once more without it, so every fresh token of such an account costs one
  more token request (a cached token costs none). A connection that names its
  scopes is not affected.
- <a name="connection-profile-migration"></a>`frodo.conn.initConnectionProfiles` (`src/ops/ConnectionProfileOps.ts`) no
  longer contains the migration of the legacy profiles file `~/.frodo/.frodorc`.
  Frodo versions before 0.16.2-11 kept their connection profiles in that file;
  the migration copied it to `Connections.json` and renamed it to
  `.frodorc.deprecated`. Since 2.0.0-30 it checked for `Connections.json` first
  and so could never act for the default profiles file: connection profiles
  that exist only in a `.frodorc` file have not been migrated since then, and
  the code that looked as if it did is removed. A `.frodorc` file is left alone.
  Re-add such connection profiles (`frodo.conn.saveConnectionProfile`, or
  `frodo conn save` of frodo-cli), or copy the file to `Connections.json`
  yourself.
- <a name="mcp-parameters-listed"></a>The MCP capabilities of 17 methods now list the parameters of their
  signature, where their TSDoc had no `@param` tags and their descriptor listed
  none. A call with `namedArgs` was forwarded as ONE object in place of the
  arguments (`idm.script.evaluateScript` received `{ script: "1+1" }` and IDM
  answered "Expecting a java.lang.String but got LinkedHashMap"); it now maps
  every name to its position, like a call with `positionalArgs`, which is
  unchanged. The capabilities are `admin.executeRfc7523AuthZGrantFlow`,
  `admin.generateRfc7523AuthZGrantArtefacts`,
  `admin.generateRfc7523ClientAuthNArtefacts`, `admin.trainAA`,
  `authz.policySet.createPolicySet`, `authz.policySet.deletePolicySet`,
  `cloud.env.readServiceAccountScopes`, `idm.crypto.decrypt`,
  `idm.script.compileScript`, `idm.script.evaluateScript`,
  `idm.system.readSystemStatus`, `oauth2oidc.endpoint.accessToken`,
  `oauth2oidc.endpoint.accessTokenRfc7523AuthZGrant`,
  `oauth2oidc.endpoint.authorize`, `oauth2oidc.endpoint.clientCredentialsGrant`,
  `oauth2oidc.endpoint.deviceAuthorizationRequest` and
  `oauth2oidc.endpoint.getTokenInfo`. Their operation type, risk class,
  `mutating`, `destructive` and the policy presets that expose them are
  unchanged. `cloud.env.readServiceAccountScopes` and
  `idm.system.readSystemStatus` took no arguments at all before (any argument
  was rejected); they now take `flatten` and `systemName`. The parameter of
  `frodo.idm.crypto.decrypt` is named `value` and typed `any` in the facade
  type (it was `script: string`, which the method never used); a call is
  unchanged. `idm.script.evaluateScript` and `idm.script.compileScript` reject a
  `script` that is not a string, for named and positional calls, before the
  call is made.
- <a name="mcp-positional-arguments"></a>The MCP runtime checks `positionalArgs` against the parameters whose schema
  the capability metadata sets explicitly (a value that is `null` or missing is
  skipped), as it already did for `namedArgs`. A schema that is only inferred
  from the declared type of a parameter is still not enforced for a positional
  call.
- <a name="log-fetch-options"></a>`frodo.cloud.log.fetch` takes `cookie`, `txid` and `filter` as optional
  parameters (`cookie?: string`, `txid?: string`, `filter?: string`), and
  `frodo.cloud.log.tail` takes `cookie?: string`. The code already ignored an
  empty value, so a caller that passes `''` is unchanged (unless it also sends
  a `pageToken`, see below); the MCP capabilities no longer reject a call that
  leaves them out, and they accept `null` for them, which counts as left out
  like an empty string. The MCP argument `pageToken` is now the `cookie` of
  these two capabilities (before, it was dropped, because only parameters named
  `pageToken` or `pageCookie` received it): a `cookie` that the caller gave
  wins; a `cookie` that is missing, `null` or empty counts as left out, and
  then `pageToken` is the cookie, unless it is empty too. A call with an empty
  `cookie` and a non-empty `pageToken` now uses the token, where it used the
  empty `cookie` before. This holds for named and for positional calls. The
  same rule fills the `pageCookie` of `idm.system.queryAllSystemObjectIds`,
  `idm.system.querySystemObjects` and `idm.managed.queryManagedObjects` from
  `pageToken`: an empty `pageCookie` and a non-empty `pageToken` now read the
  page of the token. `startTs` and `endTs` stay required.
- <a name="mcp-parameter-order"></a>The MCP capabilities of 25 methods now list the parameters of their
  signature, by the names of the signature and in its order. Their TSDoc listed
  the parameters in another order, under other names, with a malformed name or
  without one of them, so a call with `namedArgs` reached the wrong positions
  or could not give a parameter; a call with `positionalArgs` is unchanged,
  except for the three named below. A
  `namedArgs` call that gave the old name of a parameter is now rejected as an
  unknown named argument. In another order (the arguments of a named call now
  reach the positions of the signature): `agent.importAgents`,
  `authn.journey.getTreeDescendents`,
  `cloud.adminFed.createAdminFederationProvider`,
  `cloud.iga.certificationTemplate.importCertificationTemplates`,
  `cloud.iga.event.importEvents`, `cloud.iga.glossary.importGlossarySchemas`,
  `cloud.iga.requestForm.importRequestForms`,
  `cloud.iga.requestType.importRequestTypes`,
  `saml2.circlesOfTrust.importCirclesOfTrust` and
  `saml2.entityProvider.updateSaml2Provider`. Under other names:
  `authz.policySet.updatePolicySet` (`importData` is now `policySetData`),
  `idm.mapping.updateSyncMappings` (`mappingData` is now `mappings`) and
  `theme.updateThemes` (`allThemesData` and `realm` are now `themeMap`; the
  method never took a realm). With a malformed name: `idm.crypto.decryptMap`
  and `idm.crypto.encryptMap` (the name was `{{`, it is `map`) and the six
  `idm.managed.schema.{create,remove,update}ManagedObjectSchema{Flat,Relationship}Property`
  capabilities (the optional parameter had brackets in its name, such as
  `[subProperty]`; it is `subProperty`, `reverse` or `withReverse`). With a
  parameter that the TSDoc left out: `authz.policy.exportPolicy` (`options`,
  which is now an argument), and `idm.managed.queryRelatedManagedObjects` and
  `idm.managedSystem.queryManagedSystemObjects` (`pageSize`) and
  `login.getTokens` (`credentialOverride`), which are documented in the TSDoc
  and are not arguments of the capability: the capability does not offer such a
  parameter, and a call that gives it, by name or by position, is rejected
  before the method is called (a `positionalArgs` array that reaches the
  position of the parameter, for these three capabilities; the length of
  `positionalArgs` is still not checked for any other capability). A positional
  call that gave a fifth value to `idm.managed.queryRelatedManagedObjects` or a
  fourth to `idm.managedSystem.queryManagedSystemObjects`, the page size of
  their requests, is rejected now. The `pageSize` argument of a dispatch call
  is what it was: it cuts the result. The operation type, risk class,
  `mutating`, `destructive` and the policy presets of all 25 are unchanged.
- <a name="rfc7523-jwt-string"></a>`frodo.admin.generateRfc7523ClientAuthNArtefacts` now waits for the signing
  of the client authentication JWT: `jwt` of its result is the signed token (a
  string), where it was an unresolved promise that serialises as an empty
  object, and its `exp` is five minutes after the call, where it was 300, that
  is seconds since 1970, so the token was expired when it was made. A caller
  that awaited `jwt` gets the same kind of value as before; the property itself
  is no longer a promise.
- <a name="journey-import-order"></a>`frodo.authn.journey.importJourneys` (`src/ops/JourneyOps.ts`) writes the
  journeys of a batch in the order of their dependencies also when the inner
  journey is already installed in the realm, as its documentation always said.
  It used to treat an installed inner journey as ready at once, so a journey
  that uses it was written in the order of the import data, before the inner
  journey when the data lists the inner journey later. When the installed inner
  journey was disabled or incomplete, AM could refuse to save the journey that
  uses it (HTTP 500, "Could not evaluate tree"), and the inner journey was
  repaired only afterwards. Now a journey that needs another journey of the
  batch is written after it, whether that journey is installed or not, so the
  inner journey is written first, and enabled again when the import data says
  so. A journey that needs a journey that is not in the batch still needs it to
  be installed. Journeys that do not need each other keep the order of the
  import data, and the set of journeys that can be imported does not change: a
  circle of installed journeys and a journey that needs itself are still
  imported, in the order of the import data and after the journeys that could be
  ordered, and a circle of journeys that are not installed is still rejected.
  `frodo.config.importFullConfiguration` imports its journeys section through
  `importJourneys` and gets the same order, and the array `resolvedJourneys`
  that `frodo.authn.journey.resolveDependencies` fills is in that order. The
  module function `resolveInnerTreeDependencies` now shares the ordering code
  and returns the status it documents (an object with `unresolvedJourneys` and
  `resolvedJourneys`). It returned `undefined`, also when journeys stayed
  unresolved, except when the caller passed `index` and no journey could be
  resolved further. Its optional arguments `unresolvedJourneys` and
  `resolvedJourneys` now default to empty ones; leaving them out used to throw.
- <a name="failed-inner-journey"></a>With a result callback, `frodo.authn.journey.importJourneys` no longer writes
  a journey whose inner journey of the same batch could not be imported when
  that inner journey is installed. The journey is reported as failed, with an
  error that names the inner journey, as it already was when the inner journey
  is not installed. It used to be written first and reported as imported. The
  rule is the one it was: the journeys are written in the order of their
  dependencies, a journey is skipped when a journey it needs has failed before
  its turn, and an installed journey that cannot be imported because of its own
  dependencies still counts as resolved for the journeys that need it. So in a
  few cascades the journeys that are written differ from before, in either
  direction. Example: installed `A`, `B` and `G`, where `G` needs `E` (new) and
  `A`, `A` needs `B`, and `B` needs a journey that exists nowhere. `G` can be
  written before `A` is judged, and it is now, where it used to be skipped (or
  the other way round, with another order of the import data). A journey that
  cannot be resolved is never written, and the set of journeys that can be
  imported and the journeys reported as unresolved are what they were. A caller
  that depends on the old write order of installed journeys has to order them
  itself.
- <a name="internal-roles-paging"></a>`frodo.role.readInternalRoles` and `frodo.role.queryInternalRoles`
  (`src/ops/InternalRoleOps.ts`) now follow the paged results cookie to the
  last page. Before, they sent one request of one page (1000 roles) and dropped
  the cookie of the answer, so a tenant with more than 1000 internal roles got
  the first 1000 without a word. The functions that read all roles get all of
  them now: `frodo.role.exportInternalRoles` returns every role,
  `frodo.role.deleteInternalRoles` deletes every role (before, only the first
  1000: with more than 1000 roles it now deletes more), and
  `frodo.config.exportFullConfiguration` exports every internal role.
  `frodo.role.readInternalRoleByName` and `frodo.role.deleteInternalRoleByName`
  are unchanged in practice. A tenant with fewer internal roles than one page
  (1000) sends the same single request as before, and so does one with exactly
  1000 when the answer carries no cookie (when it does carry one, the read asks
  once more and ends on an empty page). A read that is answered with the cookie
  that its request carried ends with an error that says so (the message does not
  hold the cookie), instead of asking for the same page again and again. The MCP
  tool runtime no longer treats `role.readInternalRoles` and
  `role.queryInternalRoles` as capabilities that stop at 1000 items of their
  own, because they read every role: a result of exactly 1000 roles is
  `truncated: false` with a `total` of 1000 (before: `truncated: true` and a
  `total` of `null`). The limits that every list result has still apply: with
  more than 1000 roles the runtime cuts the response at its ceiling of 1000
  items (and at its size budget) and says so, `truncated: true` with the real
  `total` and a `nextPageOffset` to read on, and the warning does not name a
  limit of the capability.
- <a name="paging-errors"></a>A page that cannot be read now ends the paging loop of
  `frodo.idm.managed.updateManagedObjectsProperties`, `deleteManagedObjects`,
  `queryManagedObjects` and `queryRelatedManagedObjects`, of the four functions
  of the same names of `frodo.idm.managedSystem`
  (`updateManagedSystemObjectsProperties`, `deleteManagedSystemObjects`,
  `queryManagedSystemObjects`, `queryRelatedManagedSystemObjects`) and of
  `frodo.idm.organization.readOrganizations`. These functions caught the error
  of every page request and went on with the cookie of the last page that had
  been read, so a request that failed from the second page on was sent again
  and again and the call never ended (a request that failed once and then
  succeeded was repeated by accident, and the call still threw at the end). Now
  the first failed page request ends the loop and the call throws the error it
  always threw (same message, the cause in `originalErrors`), with that one
  cause. What lay beyond the failed page is not read: an update does not patch
  it and a delete does not delete it, and the objects of the pages that were
  read before stay patched or deleted (the message of a delete says how many).
  A failed item of a page (one patch or one delete) is reported as before and
  does not stop the next page from being read. For the two delete-all functions
  (`deleteManagedObjects` and `deleteManagedSystemObjects`) this is superseded:
  they now read every id before they delete any, a failed read deletes nothing,
  and every object is tried (see the entry **A delete-all of managed objects
  reads every id before it deletes any, and a failed read deletes nothing.**
  below).
- <a name="list-organizations-removed"></a>The module function `listOrganizationsTopDown` (`src/ops/OrganizationOps.ts`,
  never on the `frodo` facade) is removed. Nothing called it.
- <a name="delete-plain-names"></a>Every `delete*` function of the `frodo` facade that puts an id or a name into
  the path of a request, and `frodo.cloud.secret.pruneVersionsOfSecret` for the
  secret and the versions that it deletes, is covered by the request path guard
  (see the first item of this list): an id with a dot segment, a backslash, an
  escaped slash or a control character makes the request fail before it is sent.
  Before, such an id was put into the path as it was given, so
  `deleteConfigEntity('../managed/alpha_user')` could reach another object than
  the one it named. A single delete throws a `FrodoError` whose first line names
  what it was doing and whose cause is the refusal. A function that sends a
  read before the delete (the glossary of an IGA application, the assignments of
  a request form, the mappings of a connector) asks the guard about the path of
  the request that carries the id before it writes anything, so a refused id
  deletes nothing. `frodo.authn.journey.deleteJourney` never throws: the status
  that it returns is `error`, and a progress indicator may have started and is
  stopped with a failure. `frodo.cloud.iga.workflow.deleteWorkflow` with a
  result callback tells it of the refusal of the draft and of the refusal of
  the published workflow, one each, and deletes neither. A function that
  deletes a list of ids that the tenant gave, or an object that it finds by a
  name, counts a refused id as one failed item, as it does for a request that
  fails: the functions that collect their failures (`deleteFullServices`,
  `deleteConnectors`, `deleteEmailTemplates`, `deleteMappings`, `deleteAgents`
  and the four other agent lists, `deleteApplications`, `deleteCertificates`,
  `deleteCSRs`, `deleteLogApiKeys`, `deleteOAuth2Clients`,
  `deleteOAuth2TrustedJwtIssuers`, `deleteSocialIdentityProviders`,
  `deleteSaml2Providers`, `deleteCirclesOfTrust` and `deleteInternalRoles`) try
  every item and throw one error after the last one, or, where they take a
  result callback, tell it of each. `deleteJourneys` throws no error for a
  journey: a refused or failed journey is the entry of its id in the object that
  `deleteJourneys` returns, with `status: 'error'` and an `error`, as
  `deleteJourney` returns it, and a result callback is given that entry and no
  error; a node of a deleted journey that is refused is a failed node in the
  status of the journey. The functions that call `getResult`
  (`deleteConfigEntities`, `deleteConfigEntitiesByType`, `deleteScripts`,
  `deleteCustomNodes`, `deleteSecretStores`, `deleteSecretStoreMappings`,
  `pruneVersionsOfSecret`, and the IGA functions that delete all certification
  templates, events, glossary schemas, request forms, request types, scopes and
  workflows) do the same with a result callback, but without one they stop at
  the first failed item; `deleteTelemetry` stops at the first failed exporter,
  and `deleteManagedObjects` and `deleteManagedSystemObjects` stopped at the
  first failed object of a page (they now try every object: see the entry on the
  delete-all of managed objects below): all of those did that for a
  request that failed. `deleteCertificates` with `force` does not deactivate a
  certificate that the tenant lists with an id that is not one name (a slash, a
  `?`, a `%`, a dot segment, a blank, a control character): the write that
  deactivates it is not sent, and the delete that follows is the guard's, which
  refuses a dot segment, a backslash, an escaped slash, a control character and
  a `#`, and sends an id with a `?` as it is listed (the delete goes to the
  certificate before the `?`). `deleteAIAgents` looks the agent up by a filter
  and deletes it by its id: the delete is refused. The descendents that
  `deleteServiceNextDescendents` and `deleteFullService` list are encoded into
  one segment each (`a/b` included), and a descendent whose id or type is `.` or
  `..` is refused; a blank or empty id or type is not refused any more (the
  request goes to the path of the collection, `.../t/` or `.../t/%20`, and how
  a server answers it is not verified). A blank
  inside a name (`My Schedule`, `Test Policy`), a colon and a dot stay allowed.
  The id of a config entity is one name or two names joined by one `/`
  (`ui/configuration`, `emailTemplate/welcome`): a third name and an empty name
  are refused by the row of the table for every config request, not only by the
  deletes. The id of a mapping that `deleteMapping` takes is `mapping/<name>` or
  `sync/<name>`: a legacy `sync/<name>` id is compared with the entries of the
  `sync` configuration in memory and never reaches a path. The id of a service
  of a realm and the id of a global service go into the path as they are given
  (`federation/common`, `federation/multi` and `federation/saml2soapbinding`,
  the federation services of the global configuration, hold one `/`).
  `frodo.service.importService` and `importServices` with the option that cleans
  first (`clean`) delete through `deleteFullService`. The email template
  functions take the name after the prefix, so
  `deleteEmailTemplate('emailTemplate/welcome')` is refused (it is sent as
  `emailTemplate/emailTemplate/welcome`, three names, which the row of the config
  table refuses); give it `welcome`. `deleteEmailTemplates`
  still refuses a listed entity whose id does not start with `emailTemplate/`
  (the list is read with a filter on the start of the id, and an entity of
  another type can start with the same letters); `deleteConnectors` reads its
  list with the same filter on `provisioner.openicf`, so it has no test of its
  own. The entity id that
  `deleteSaml2Provider` takes is a URL and is not checked: the id that the
  tenant lists for the provider goes into the path. The id of a secret store of
  the type that has one store and no id (`EnvironmentAndSystemPropertySecretStore`)
  is not sent. The type that `deleteManagedObject`, `deleteManagedObjects`,
  `deleteManagedSystemObject` and `deleteManagedSystemObjects` take is checked
  by the one-name check and the list of the managed system object types, before
  the query or the delete that holds it.
  `frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments` puts the
  workflow id into the path of two reads; the other ids select which
  assignments are looked at (only those of exactly that id, see the entry on
  exact ids below), and the assignments are removed with the body of a POST
  that holds what the tenant listed. The functions that have no id in the path
  of a request, the functions of `frodo.theme`,
  `frodo.idm.staticUserMapping.deleteStaticUserMapping` and
  `frodo.oauth2oidc.provider.deleteOAuth2Provider`, are not changed, and neither
  are `frodo.idm.remoteProxy.deleteRemoteProxy` and `deleteRemoteProxies` and
  `frodo.oauth2oidc.cimd.deleteCIMDProfile` and `deleteCIMDProfiles`, which have
  a check of their own.
- <a name="delete-services-in-turn"></a>`frodo.service.deleteFullServices` deletes the services one after the other,
  in the order of the list that the tenant gives. It deleted them all at once,
  so the order of the requests, of the messages and of the errors followed which
  delete was answered first.
- <a name="delete-connector-mappings"></a>`frodo.idm.connector.deleteConnectors(true)` now deletes the mappings of every
  connector before the connector, as its documentation says ("deep delete
  (remove dependencies)"). It looked the mappings up by the id of the connector,
  which includes `provisioner.openicf/`, and the mappings name a connector
  without it (`system/<name>/account`), so it found none and a deep delete left
  every mapping behind. `frodo.idm.connector.deleteConnector(name, true)` was
  not affected.
- <a name="delete-exact-match"></a>A `delete*` function that looks an object up by an id or a name that the
  caller typed now deletes only an object whose id or name is equal to the one
  given, compared exactly: the case of the letters counts, a blank counts, and
  no character is a pattern. This covers `frodo.agent.deleteJavaAgent`,
  `deleteWebAgent`, `deleteIdentityGatewayAgent` and `deleteAIAgent`,
  `frodo.script.deleteScriptByName`,
  `frodo.authz.resourceType.deleteResourceTypeByName`,
  `frodo.role.deleteInternalRoleByName`, `frodo.app.deleteApplicationByName`,
  `frodo.app.deleteApplicationOwnedObjectsByName` (it deletes the objects of
  the application that it finds by name),
  `frodo.saml2.entityProvider.deleteSaml2Provider` and
  `frodo.cloud.iga.event.deleteEventByName`,
  `frodo.cloud.iga.requestForm.deleteRequestFormByName` and
  `frodo.cloud.iga.requestType.deleteRequestTypeByName`. The id or the name goes
  into a filter of the lookup, and a value that holds a quote, a filter operator
  or a pattern character could make the filter match another object than the one
  that was named. Before, the object or objects that the lookup returned were
  deleted, and the four agent functions deleted every object returned; now an
  answer that holds no object with that id or name deletes nothing and ends in
  the same "not found" error, and an answer that holds more than one object with
  it deletes nothing and ends in the same "found" error. The agent functions,
  `deleteScriptByName`, `deleteApplicationByName` and
  `deleteApplicationOwnedObjectsByName` have a new one that holds no id or name:
  "More than one agent has this id: none was deleted", "More than one script has
  this name: none was deleted" and "More than one application has this name:
  none was deleted" (`deleteScriptByName` deleted the first of them before). The
  lookup that is sent is the one that was sent before, except that
  `deleteApplicationByName` and `deleteInternalRoleByName` also ask for the
  `name` of what they look up (`_fields=_id,name` instead of `_fields=_id`),
  because they compare it, and `readInternalRoleByName` adds the `name` to a
  list of fields that you give it and that lacks it. A name that was typed in
  another case than the stored one, which a server may have matched, is not
  found now by these functions; type the name as it is stored. This holds for a
  role too: `deleteInternalRoleByName` does not find a role that was typed in
  another case. The functions that read an object by the same name
  (`frodo.script.readScriptByName`,
  `frodo.authz.resourceType.readResourceTypeByName`,
  `frodo.role.readInternalRoleByName`,
  `frodo.saml2.entityProvider.readSaml2ProviderStub`, `readSaml2Provider` and
  `exportSaml2Provider`, `frodo.cloud.iga.event.readEventByName`,
  `frodo.cloud.iga.requestForm.readRequestFormByName` and
  `frodo.cloud.iga.requestType.readRequestTypeByName`) use the same exact
  match. The functions that read, export, enable, disable or validate an
  application by its name (`frodo.app.readApplicationByName` and the functions
  that use it) are not changed: they keep the lookup as it was, which a server
  may answer for a name in another case, so only the two deletes by the name of
  an application compare it exactly.
  `frodo.idm.config.deleteConfigEntitiesByType` deletes only the entity whose id
  is the type and the entities whose id starts with the type and a slash (the
  type `schedule` no longer deletes `scheduler`).
  `frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments` looks only
  at the assignments of the workflow, application and request type ids that it
  is given (it also took those of every id that starts with the given one).
- <a name="system-roles"></a>The internal system roles are kept apart from the other internal roles. They
  are the seven roles that IDM defines when it first starts: `openidm-admin`,
  `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`,
  `openidm-tasks-manager` and `platform-provisioning`. A role is one of them by
  its id, never by what it grants; the case of the letters does not matter, and
  the regular functions refuse more spellings than that (see below). Before, `frodo.role`
  read, wrote and deleted them like any other role. Now no function of
  `frodo.role` reads, lists, exports, writes, imports or deletes one, and a new
  namespace, `frodo.roleSystem`, reads and deletes them:
  - `readInternalRoles`, `queryInternalRoles` (also when its filter matches one),
    `exportInternalRoles`, `frodo.config.exportFullConfiguration` and
    `pullInternalRolesConfig` leave them out. They send the request that they
    always sent and drop the roles from the answer. A built-in role that a
    tenant has given privileges is no longer pulled, and no finding says so.
  - `readInternalRole`, `readInternalRoleByName`, `createInternalRole` (with an
    `_id` that is one of them), `updateInternalRole`, `deleteInternalRole`,
    `deleteInternalRoleByName`, `exportInternalRole`,
    `exportInternalRoleByName`, `importInternalRole`,
    `importInternalRoleByName` and `importFirstInternalRole` refuse the id (the
    typed name, for the functions by name) with an error that points at the
    system functions, and send no request. A custom role that is named like one
    of the seven but has an id of its own is reached by its id only.
  - The functions that take the id of a role, and the `_id` of the data that
    they write, refuse an id that is not one name before they compare it with
    the seven (a check that stays in the functions of `frodo.role`: the request
    path guard reads a URL, not a slot or a body, so it cannot tell
    `openidm-admin/` from `openidm-admin`), so that no spelling of one of the
    seven reaches a system role:
    `openidm-admin ` (a blank at an end), `openidm%2Dadmin`,
    `x/../openidm-admin`, `openidm-admin?a=b` and `openidm-admin#f` are
    refused, and so is `openidm-admin;x`, which names the role before the `;`
    (the part before a `;` has to be one name too: `openidm-admin ;x` is refused
    as an id that is not one name). An id that is not one name is empty, `.` or
    `..`, starts with `;`, holds `/`, `\`, `?`, `#`, `%`, a control character
    or a lone surrogate, or starts or ends with a blank. This changes the
    functions `readInternalRole`, `exportInternalRole`, `createInternalRole`,
    `updateInternalRole`, `importInternalRole`, `importInternalRoleByName`,
    `importFirstInternalRole` and `importInternalRoles` (and the push of a file
    set) for a caller that gave such an id for a role that is not a system role:
    before, the id was put into the path of the request as it was given, so that
    it reached another role than the one it named or none; now it is refused and
    nothing is sent (the dot segments are refused by the request path guard in
    every case, see the first item of this list). A caller whose role ids are
    uuids or words is not affected. A body whose `_id` is one of the seven, or is not one name, is
    refused too when the id of the path is another one (`updateInternalRole('other-key',
    { _id: 'openidm-admin' })`), and so is a patch operation that sets the field
    `_id` (`/_id`, `_id` or `/_id/`) to one of them; a body `_id` that differs
    from the id of the path and is one name is not compared with it, as for the
    managed objects.
  - The regular functions compare an id with the seven in a FOLDED form, and
    refuse every id that folds onto one of them as that role. What is folded:
    the case of the letters, the compatibility forms of the letters (full width
    and superscript letters, the long s, the Kelvin sign, the dotless i),
    combining marks of every kind, format and control characters (the soft
    hyphen, the zero width space, the byte order mark), unassigned code points
    (among them the default ignorable ones), the Hangul fillers, and every dash
    (a hyphen, an en dash, the minus sign, the full width hyphen); the Mongolian
    free variation sign (U+1806) counts both as a dash and as a character that
    is ignored. What is not folded: a server that normalises the whole path
    before it parses it, for which U+037E, U+FF1B and U+FE54 act as a `;` and
    U+FF0F as a `/` (the checks of one name and of the `;` look at the id as it
    is typed), and any other equivalence that a platform may have and that is
    not listed here. The platform's own matching of ids is not verified, so the
    folds are a choice, not a proof. The price is that a custom role whose id
    folds onto one of the seven (for example `openidm-admın`) is refused by every
    function of `frodo.role`, and the lists of `frodo.role` leave such a role out:
    no library function reads or deletes it. Only an id whose folded form is
    exactly one of the seven is refused. The system functions accept nothing but
    the seven ids as they are listed, apart from the case of the ASCII letters,
    and send the listed spelling: they never send a folded spelling.
  - `deleteInternalRoles` never requests them: it deletes every other role,
    with or without privileges.
  - `importInternalRoles` reports a system role in an import file as a role that
    failed, and imports the others. Every export of the configuration that was
    made before this change holds the seven, so the section of the internal
    roles of a full import (`frodo.config.importFullConfiguration`) of such an
    export imports the other roles and refuses the seven. With a result
    callback, each refusal is reported separately as
    `Error importing internal role <id>`, the imported roles are in the result,
    and the import goes on with the other sections and the realms. WITHOUT a
    result callback, one error, `Error Importing Internal Roles`, with an error
    nested for each system role, is thrown at the end of the section and leaves
    the function, so that nothing after it is imported: no realm (shown by a
    test) and none of the global sections that follow the internal roles. A
    caller of the full import that has no result callback must pass one, or
    drop the seven roles from
    `internalRole` before it imports an export that was made before this
    change. A command line that passes a callback reports the errors and a
    failure of the import for such an export. `pushInternalRolesConfig` gives a file whose `_id` is one of
    the seven an outcome with the error and sends nothing for it.
  - `frodo.roleSystem` has `readInternalSystemRole`, `readInternalSystemRoles`
    and `deleteInternalSystemRole`. The delete takes one of the seven ids and
    deletes the role when it is asked to (as a capability of the MCP server it is
    `critical`, which only the `admin` policy preset allows). It takes the id as
    listed, in any case of the ASCII letters, and nothing else: `openidm-admin `,
    `openidm%2Dadmin` and a folded spelling are refused. No
    function updates an internal system role any more: a built-in role that was
    changed can be read with `readInternalSystemRole`, and no library function
    writes it back.
- <a name="managed-object-type-names"></a>The functions that put a managed object type into the path of a request refuse
  a type that is not one name before they compare it with the managed system
  object types (`svcacct`, `teammember`), so that no spelling of a system type
  reaches it through a regular type: `x/../svcacct`, `svcacct `, `svcacc%74`
  and `svcacct/` are refused. The check is the precondition of the comparison
  with the list: the request path guard reads a URL, not a slot, so it cannot
  tell the type `svcacct/` from the type `svcacct`. Which functions: the
  functions of `frodo.idm.managed` (`createManagedObject`,
  `findOrCreateManagedObject`, `readManagedObject`, `readManagedObjects`,
  `countManagedObjects`, `updateManagedObject`, `updateManagedObjectProperties`,
  `updateManagedObjectsProperties`, `queryManagedObjects`,
  `queryRelatedManagedObjects`, `readRelationship`, `addRelationship`,
  `removeRelationship`, `replaceRelationship`, and `resolveIdentity` for an
  identity that has no realm), the functions of `frodo.idm.managed.schema` that
  read, write or remove a schema or one of its properties, the functions of
  `frodo.idm.managedSystem` (they refuse a type that is not a member with
  `Unsupported managed system object type: <type>`, which is unchanged),
  `frodo.cloud.serviceAccount.getServiceAccount`, the capabilities of the MCP
  server that call them, and every function that builds a type from the name of
  a realm and calls them, such as `frodo.idm.organization.readOrganizations` and
  the functions of the AI agents. The id of an object, the name of a schema
  property and the name of a relationship are not checked per function any
  more: they are covered by the request path guard (see the first item of this
  list), so `readManagedObject('alpha_user', '../svcacct/x')`, which read the
  object `x` of the managed system object type `svcacct` because the request
  layer resolves `..`, and `readManagedSystemObject('svcacct',
  '../../config/managed')`, which read the managed configuration, are refused
  and send nothing. A value with a `/` inside (`a/b`) is not refused by the
  guard: it asks for a path below the object that is addressed. A `?` is not
  refused either, and it is not a path below the object: the first `?` starts
  the query, so `x?y` addresses the object `x` (see the first item of this
  list). A value that is not text is written into the path as text, so
  `deleteManagedObject(type, undefined)` deletes the object `undefined`. The
  functions of `frodo.idm.managed.schema` that use no path
  (`createManagedObjectSchemaFlatProperty`,
  `updateManagedObjectSchemaFlatProperty`,
  `removeManagedObjectSchemaFlatProperty`, `createManagedObjectType`,
  `updateManagedObjectType` and `removeManagedObjectType`: they compare the type
  and the property name with the entries of the configuration in memory) are not
  changed. A type that names a system type before a path parameter
  (`svcacct;x`) is refused as that system type; apart from that the comparison
  with the two names is exact (`SVCACCT` is another type). A caller whose ids are
  uuids, user names, e-mail addresses or names such as `a.b`, and whose types
  are names such as `alpha_user`, is not affected. In
  `updateManagedObjectsProperties` an object whose id is refused is reported in
  the error that the function throws after it has patched the others; in
  `deleteManagedObjects` the rest of that page was not deleted, as for any other
  failure of a delete in the loop (this changed again: the function now tries
  every object, see the entry on the delete-all of managed objects below). A
  Cloud state whose realm is the root realm `/` builds the types `/_user` and
  `/_organization`, which no tenant has: a function that reads them now fails on
  the client, before any request, and failed on the answer of the tenant
  before.
- <a name="unavailable-is-an-error"></a>**A read no longer hides the answer "This operation is not available in
  PingOne Advanced Identity Cloud." in an empty result.** PingOne Advanced
  Identity Cloud answers some requests with HTTP 403 and that text, for example
  every list of SAML2 providers, agents or OAuth2 clients of the root realm of a
  tenant: the deployment does not offer the thing, which is not the same as having
  none. Twelve functions used to answer an empty list (`null` for the two that read
  an object) and now throw a `FrodoError` with the new code
  `OPERATION_NOT_AVAILABLE` (`FrodoError.codes` lists it):
  `frodo.saml2.entityProvider.readSaml2ProviderStubs`,
  `frodo.service.getListOfServices` and `getFullServices`,
  `frodo.authn.settings.readAuthenticationSettings` (`null`),
  `frodo.agent.readAgents`, `readAgentGroups` and `readAgentTypes` (the list of
  agent types of a realm, which `readAgents`, `isCIMDProfileAvailable` and the
  pull of the agents also ask for),
  `frodo.oauth2oidc.client.readOAuth2Clients`,
  `frodo.oauth2oidc.issuer.readOAuth2TrustedJwtIssuers`,
  `frodo.oauth2oidc.provider.readOAuth2Provider` (`null`),
  `frodo.secretStore.readSecretStores` and
  `frodo.oauth2oidc.external.readSocialIdentityProviders`. The read of the entity
  ids that the imports of circles of trust use (`readSaml2EntityIds` of
  `src/ops/Saml2Ops.ts`, not on the facade) throws it too, and
  `frodo.saml2.circlesOfTrust.readCirclesOfTrust`, which already threw, now has the
  code (and fails, like the other list reads, for an answer that is not a page or a
  page that says it is cut). The error is built like the one of a missing scope: the
  code is on the error, `httpStatus` is 403, `httpMessage` is the text of the
  platform and the error of the request is `originalErrors[0]`; for the functions
  that wrap the read of another one (`getFullServices`, `readAgents` of a realm and
  the functions that delete everything) the error at the top has the code,
  `httpStatus` and `httpMessage` as well, and the error of the request is one level
  down. An error that wraps one of these in a wrapper of its own does not copy the
  code, so look through `originalErrors`. A 404 that `readAgents`,
  `readAgentTypes` and `readOAuth2Provider` answer with an empty list or `null`, the
  403 of a service account that may not list the social identity providers of the
  root realm, and every other failure are unchanged. A caller that wants to go on
  without the thing catches the code and goes on; a caller that decides on the list
  (delete what has no provider, report a reference as missing) now gets the error
  where it used to get a list that was empty because the realm refuses. That reaches
  more than the twelve names: a function that needs one object of such a realm now
  fails with the code where it failed with "not found" or went on without the
  thing. They are `readAgent`, `readAgentGroup`, `deleteAgent`, `exportAgent` and
  `exportAgentGroup` (they failed with "agent 'a1' not found" or "agent group 'g1'
  does not exist"), `readSocialIdentityProvider` and `deleteSocialIdentityProvider`,
  `exportOAuth2Client` (it exported the client with no provider, `_provider: null`,
  when only the provider was refused), `importCircleOfTrust`,
  `importFirstCircleOfTrust` and `importCirclesOfTrust` (they throw the code, also
  `importCirclesOfTrust` with a result callback; the entity ids were an empty
  list, so every trusted provider was dropped silently), and the secret store
  functions that look a store up by id when they are not given its type
  (`readSecretStore`, `readSecretStoreMapping`, `readSecretStoreMappings`,
  `createSecretStoreMapping`, `updateSecretStoreMapping`,
  `deleteSecretStoreMapping` and `deleteSecretStoreMappings`: "secret store 'x'
  not found"; and `importSecretStores`, only when it is given a store id and the
  store in the file has no type). All of them carry the code on the error they
  throw, except the secret store functions other than `updateSecretStoreMapping`,
  which wrap what they read in an error of their own and keep it in the chain
  (`importSecretStores` throws nothing: it gives the callback the error
  "Error importing ... secret store x" and the code is in the chain of that error).
  A call that is given the type of the store looks nothing up and is unchanged.
  `deleteSecretStore` and `deleteSecretStores` are not changed on a PingOne
  Advanced Identity Cloud tenant, the deployment that answers with this text: they
  refuse the delete before they read anything, with their own error "Delete
  operation is not available in PingOne Advanced Identity Cloud." that has no code,
  as they always did. The look-up of the store, and with it the code, is reached
  only on another deployment. The
  references of an application (`readApplicationReferences`) report its SAML2
  providers as `unreadable`, with the code, where they reported them as `missing`,
  when the realm refuses the list of entity ids.
  Nothing changes for the exports, which skip it as before: every `export*`
  function of these things (and so `frodo.config.exportFullConfiguration` and
  `exportJourney` with its dependencies, which exports the journey without the SAML2
  providers, the circles of trust and the social identity providers that the realm
  does not offer) returns what an empty realm returns (`exportServices` skips what
  `getFullServices` throws), and
  `getResult` skips the code however deep it is wrapped, and so does the read of the
  secret store mappings of a realm for the AI agent feature
  (`src/ops/cloud/idmFeature/AIAgentFeatureTenant.ts`), which goes on with no
  mappings. The pulls of the agents
  and of the trusted JWT issuers report such a realm as one that does not offer the
  type (a finding of the kind `notice`) where they used to give no finding, and
  `frodo.oauth2oidc.issuer.pushTrustedJwtIssuersConfig` sends no file to such a
  realm and returns one outcome with `skipped` for it, where it returned one failure
  for each file. The
  functions that delete everything of such a realm (`deleteSaml2Providers`,
  `deleteAgents`, `deleteOAuth2Clients`, `deleteOAuth2TrustedJwtIssuers`,
  `deleteSecretStores` (on a Cloud tenant it still refuses first, as said above),
  `deleteSocialIdentityProviders`, `deleteFullServices` and
  `deleteCirclesOfTrust`) now throw the code and delete nothing; they used to answer
  an empty list of deleted objects (`deleteCirclesOfTrust` also dropped the cause of
  a failed read, which it now keeps). The same holds for an answer that is not a
  page of circles of trust, or a page that says it is cut: `deleteCirclesOfTrust`
  now deletes nothing and throws (it deleted the circles of the first page), and
  `exportCirclesOfTrust` exports nothing and throws, with no code and no skip (it
  exported the first page).
  The question functions `isAgentTypeOffered` and `isCIMDProfileAvailable` never
  throw the code: they answer `false`, as they did. The reads also throw now where
  they used to return an odd value: for an answer that is not a page (`{}`, an empty
  text, a login page, no `result`) or not an object, and for a page that says it is
  cut (a paged results cookie, or more results remaining); an empty page is believed.
  Through the MCP server the call fails with an error that holds the text of the
  platform, where the tool used to answer an empty list. The rule is recorded in
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/0024-a-read-does-not-hide-a-refusal-and-the-export-skips-it.md
  (proposed). A command line that builds against this release needs a hint for the
  new code in its table (`ERROR_CODE_HINTS`).
- <a name="script-missing-esv"></a>**A script that names an ESV that does not exist is not written.** The
  functions that write the text of a script (`frodo.script.createScript`,
  `updateScript`, `updateScriptSource` and `importScripts`) and of a custom node
  (`frodo.authn.node.updateCustomNode` and `importCustomNodes`), also when another
  import function calls them, now refuse a text that names an ESV placeholder
  (`&{esv.<name>}`, comments included) for an ESV that the tenant does not hold,
  with the new code `ESV_PLACEHOLDER_UNRESOLVED`, or that they cannot verify
  because the ESVs of a Cloud tenant cannot be read, with the new code
  `ESV_PLACEHOLDER_UNVERIFIED`; nothing is written. They used to write the text,
  which can stop AM from starting. The code is on the error that the function
  throws, or on the error that it wraps, as for the other codes. The ESV of a
  placeholder is found by the one documented mapping, each `.` of the name is a
  `-` of the id (`esv.a.b` is `esv-a-b`), and by nothing else: a different case,
  `_` or a `-` typed in the name (`&{esv.a-b}`) does not match, and the refusal
  names an ESV with a similar spelling as a hint. A secret that exists but is not
  allowed in placeholders is refused with `ESV_PLACEHOLDER_UNRESOLVED` as well.
  When a variable and a secret have the same id, the variable is found first and
  can hide a restricted secret; a `useInPlaceholders` that is absent or not a
  boolean counts as allowed. When the ESVs cannot be read, a name with a typed `-`
  is reported as `ESV_PLACEHOLDER_UNVERIFIED` like the others, not with the
  sentence that names the form (that sentence appears once the lists were read).
  Only the `script` field of a script and of a custom node is read, not their
  other fields (the properties, the display name, the description). A placeholder with a default, a name outside
  `esv.`, a bare `esv.x`, a form that is not the documented one (blanks inside the
  braces, upper case `ESV`, a name split by a line break, a placeholder that is not
  closed, a name that is empty or holds a character outside `A-Za-z0-9_.-`: a
  blank, `%`, a non-ASCII letter) and a text without a placeholder are not checked.
  A default that is not closed ends with its line or the text and the placeholders
  written in it are checked, but only while no later `}` of the surrounding code
  closes it: `function f(){var s="&{esv.a|";return "&{esv.b}"}` leaves `esv.b`
  unchecked (the text is malformed, and what the platform reads from it is not
  measured; a known limit). A deployment that has no ESV API gets a notice and the
  write goes on, and a deployment type that is not known is asked like a Cloud
  tenant and refused when the ESVs cannot be read. A notice is printed once for
  each distinct ESV in ten seconds (on a deployment without an ESV API, for each
  distinct set of placeholders), so 50 scripts that name 50 ESVs that are not
  applied yet print 50 notices (accepted). `frodo.config.importFullConfiguration`
  imports the custom nodes before the variables and secrets, so the ids of the
  variables and secrets of the import data count as present until their own steps
  are done, by what the data holds and not by what the import achieves or by the
  flag: a custom node of that import is written on the promise that its ESV
  follows and stays written if that import fails, a secret of the data that is not
  allowed in placeholders counts as declared for it (the same secret already in the
  tenant is refused), and the scripts of the realms, which come after, are checked
  against the tenant. The new state option `allowUnresolvedEsvPlaceholders`
  (`state.setAllowUnresolvedEsvPlaceholders(true)`, off by default, never read from
  the environment) writes the text anyway, and the MCP server carries it to the
  instances that it makes for a request. The rule is recorded in
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md
  (proposed). A command line that builds against this release needs a hint for each
  new code in its table (`ERROR_CODE_HINTS`).
- <a name="push-missing-esv"></a>**A push of a file set refuses an object that names an ESV that does not
  exist.** Every `push…Config` method of the facade (one for each configuration
  type of the file-set registry, AM and IDM) now reads every string and every
  member name of an object, at any depth, with the files that the object names put
  in and its placeholders filled, before it writes the object. When an ESV
  placeholder (`&{esv.<name>}`) names an ESV that the tenant does not hold, the
  object is not written and its outcome has the error with the code
  `ESV_PLACEHOLDER_UNRESOLVED`; when the ESVs of a Cloud tenant cannot be read, or
  the credential lacks the scope `fr:idc:esv:read` (no request is then sent), it has
  `ESV_PLACEHOLDER_UNVERIFIED`. The other objects of the push are written, and a
  push whose objects name no ESV sends no request for the ESVs. They used to write
  the object. The rules are those of a script that names an ESV (the mapping of the
  name to an id, a placeholder with a default, a name outside `esv.`, a secret that
  placeholders may not use, the notices, the two cached reads of the ESVs), and the
  state option `allowUnresolvedEsvPlaceholders`
  (`state.setAllowUnresolvedEsvPlaceholders(true)`) lifts the refusal for a push
  too. The script of a custom node is checked once, as script text. Not covered, and
  not changed by this release: the imports (`frodo.config.importFullConfiguration`,
  `frodo.idm.config.importConfigEntities`, `frodo.idm.connector.importConnectors`,
  `frodo.idm.mapping.importMappings`, `frodo.idm.remoteProxy.importRemoteProxies`
  and the import capabilities of the MCP server) and raw requests, which still write
  an object that names an ESV that does not exist. The rule is recorded in
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md
  (proposed). A command line that builds against this release needs to offer the
  option on the commands that push.
- <a name="service-enabled-switch"></a>**A service entry is written with its `enabled` switch.** The functions that
  write the entries of the services of Access Management, `frodo.service.importService`
  and `importServices`, `frodo.config.importFullConfiguration` (its services step)
  and everything that imports service entries through them (the command line and the
  MCP server), used to remove the top-level `enabled` of every entry before the PUT.
  The line dates from 2022 and its reason is not recorded. They now send the entry
  as the export holds it: an entry that was exported as disabled (for example the
  global `CorsService`, or the global `idm-integration` entry of a classic
  deployment) is sent as disabled, and an entry that was exported as enabled is sent
  as enabled; before, the import never sent the switch. An entry that has no
  `enabled` is sent without it; none is added. `_rev`, `location` and
  `nextDescendents` are still removed from the PUT of the entry (the first PUT of the
  email service also leaves out `transportType`, which its second PUT carries; that
  second PUT is made only when the entry has next descendents). Each next descendent
  is written with its own PUT, and its own `enabled` is sent as it is. If you relied
  on the old behaviour (an import that never sends the switch of an entry), remove
  `enabled` from the entries of your export data before you import them, or set it
  to the value that the tenant should have. In the library's recordings seven
  service entries carry the switch: six have `true` (the global `CorsService`,
  `GoogleCloudServiceAccountService` and `monitoring`, and the realm
  `SocialIdentityProviders`, `pingOneWorkerService` and `selfServiceTrees`) and the
  global `idm-integration` entry of a classic deployment has `false` (4 recordings), so
  an import of that export now sends `false` for it, where it sent nothing before.
  In short, an import now sends a disabled entry as disabled, and a deployment that
  refuses it answers with an error for that entry. What each function does with
  that error: `importService` throws `Error importing service <id>`, whose cause is
  `Error putting global full service config <id>` (for an entry of a realm: `Error
  putting <realm> realm full service config <id>`), which holds the error of the
  request. `importServices` still tries every other entry. Without a result callback
  it throws, after the last entry, ONE `FrodoError`, `Error putting global full
  service configs` (or `Error putting <realm> realm full service configs`), whose
  causes are one `Error putting ... full service config <id>` for each failed entry
  (each of them names its entry and holds the error of its request), and
  `importServices` wraps it as `Error importing services`. With a result callback
  each failed entry is reported to the callback as `Error importing service <id>`
  (with the same cause below it), the entries that could be written are reported as
  results, and nothing is thrown. In `importFullConfiguration` a failure of the
  services step is wrapped once more, as `Error Importing Services`; with a result
  callback it is passed to the callback and the import goes on with the next step,
  without a callback the import stops at that step with the error.
  What was checked against a tenant: on a Cloud development tenant the global
  `CorsService` entry (the keys `_id`, `_rev`, `_type` and `enabled`, with
  `enabled: true`) was written three ways, and each answer was 200 and left the
  stored entry unchanged (its revision did not change): a raw PUT of the entry as it
  was read, `importService` of release 5.0.0-68 (which leaves the key out) and
  `importService` of this change (which sends `enabled: true`). The same
  `importService` with `enabled: false` was refused by the tenant with HTTP 400 (the
  error was "Error importing service CorsService"), and the entry stayed
  `enabled: true` (five fresh reads afterwards; the number of entries and the two
  next descendents of the entry were unchanged); the body of the answer was not kept,
  so the reason is not known. Not answered: whether a tenant stores `enabled: false`
  through any PUT (in the check the one PUT with `false` was refused, so no `false`
  was stored), and whether leaving the key out re-enables an entry. Only that one
  global entry was written. The check looked for another entry that could take a
  write of its own value (a global entry with exactly the keys `_id`, `_rev`, `_type`
  and `enabled`, a boolean `enabled` and no next descendents) and found none (the
  tenant had 2 global entries, 12 in the realm alpha and 5 in bravo, and none of
  them is stored as `false`). Classic and ForgeOps deployments were not asked. The
  recordings of the library hold no PUT of a service entry. frodo-lib#1152 has the
  details. `frodo.service.pushServicesConfig` (see the next item) sends each service
  as its file holds it, `enabled: false` included, and does not retry without the
  switch: a tenant that refuses the entry gives a failed outcome for that service, and
  the other services of the push are still written.
- New in 5.x: `frodo.secretStore.pullSecretMappingsConfig` and
  `pushSecretMappingsConfig` (the mappings of the secret store `ESV` of every
  realm), and `frodo.idm.config.pullOrgPrivilegesConfig` and
  `pushOrgPrivilegesConfig` (the organization privileges: `privilegeAssignments`
  and one entity for each realm). They carry the logic that the config-manager
  commands of frodo-cli had for these types, and differ from what the commands
  did in these ways, so a command line that moves to them changes with them:
  - A push does not read the list of realms, it pushes the realm folders that the
    file set holds (so the organization privileges of a realm that the tenant does
    not have are pushed too, where the command pushed only the realms that the
    tenant lists), and it writes in the order of the ids (the command wrote the
    privilege assignments first, then the realms in the order of the list of
    realms).
  - A push of the secret mappings refuses with no request a file whose `_id` is
    not one name, or whose `secretId` is not the `_id`, where the command sent
    what the file held (the request is made for the `secretId`). Of two secret
    mapping files whose ids differ only in case the later fails.
  - A push of the organization privileges takes the id of an entity from the
    `_id` that a `.json` file holds, whatever the file is called, and never from
    its name. The command read only the file `<id>.json` of each id that it knew
    and refused one whose `_id` differed from its name: it ignored a file
    `x.json` that holds `alphaOrgPrivileges`, which is pushed now, and a file
    `alphaOrgPrivileges.json` that holds `bravoOrgPrivileges` ended the command
    with 1 after its one read of the list of realms and with no write, where it
    is pushed now as `bravoOrgPrivileges`. The function, which reads nothing,
    refuses with no request an `_id` that is not `privilegeAssignments`,
    `privileges` or a name that ends in `OrgPrivileges`, and `privileges` when the
    deployment is Cloud (the root realm of Cloud has no organization privileges, a
    pull never reads it there, and the full push of the command never wrote it
    there).
  - The narrowing by name that the commands had (`-n`: one secret mapping on a
    pull and on a push, one entity on a pull of the organization privileges, the
    one file of a push of the organization privileges, each with an error for a
    name that matches nothing) is `select` of these functions (see the entry on
    the selection of one object).
  - A push that has nothing to push gives no outcome and says nothing: a file set
    without the folder `org-privileges`, a named realm of the secret mappings
    without its folder, and the named root realm of a Cloud deployment (the
    command printed an error and ended with 1 for the first two; it skipped the
    root realm of Cloud without a word, as the push does, where a pull of it gives
    a `notice` finding). The command line has to say what is missing.
  - A pull writes every `${` as `\${`, so that a push reads it as text and fills
    only the names of the state that a person wrote there; the command wrote the
    text as it was. The recordings of the command hold no `${`, so the files of
    their answers are the same, byte for byte.
  - A pull writes no file for an id that is not one name (a path separator, a
    leading or trailing space, a `%XX`, a control character, `.`, `..` or `${`),
    and gives a `refused` finding that names it, where the command wrote a file
    for it, with the separators and control characters percent-encoded and the
    rest as it was; for `.` and `..` it wrote no file either, it refused them as
    failed items. The file name of a long id is cut and ends with a checksum of
    the whole id, and a push never reads a name.
  - A pull gives a `collision` finding for two secret mappings of one realm whose
    ids differ only in case or in Unicode form, and keeps the id that sorts first
    (in ordinal order), where the command kept the one that the tenant listed
    first. It gives one for two realms whose names give one folder (`alpha` and
    `Alpha`) too, and for the secret mappings, the password policy and the
    authentication settings it keeps the realm that the tenant listed first, as
    the command did. For the organization privileges the two realms give two
    entities whose ids differ only in case, `alphaOrgPrivileges` and
    `AlphaOrgPrivileges`, and the function keeps the one whose id sorts first,
    `AlphaOrgPrivileges`, whichever realm the tenant listed first, where the
    command kept the entity of the realm that the tenant listed first: the file
    differs when `alpha` is listed before `Alpha`. The command counted the one
    that it did not keep as a failed item of its export and ended with 1; the
    function gives the finding and the caller decides. A realm that cannot be
    read, and an entity that cannot be read, are findings of the pull too, where
    the command counted them as failed items and ended with 1; it went on with
    the other realms and entities, and so does the function. It gives the files
    of the others and a finding for each failure, and the caller decides the exit
    code from the findings. A pull of the organization privileges in which an
    entity did not become its file (it could not be read, the tenant answered
    with another entity than the one that was asked for or with something that is
    not an entity, or the tenant lists a realm whose name cannot be a name in a
    request) owns no folder: the set lacks that file, and a caller that cleans an
    owned folder would remove it.
- New in 5.x: `frodo.idm.config.pullPasswordPolicyConfig` and
  `pushPasswordPolicyConfig` (the password policy: the config entity
  `fieldPolicy/<realm>_user` of each realm, `fieldPolicy/user` for the root realm
  of a deployment that is not Cloud). They carry the logic that the config-manager
  commands had for this type, with the same requests (the list of realms, then
  one entity for each realm, and on a push one `PUT` for each file) and the same
  file names, and differ in these ways: a push refuses with no request a file whose
  `_id` is not the id of the entity of its realm, where the command sent the whole
  `idm` map that the file held, whatever it named (a file may still hold the entity
  itself or the entity as the only member of `idm`, and a file that holds both an
  `_id` and an `idm` is read as the entity itself, where the command took the `idm`
  map first); a push writes the realms in the order of the realm folders, and a
  file set without a `realms` folder gives no outcome and says nothing, where the
  command printed an error and ended with 1 (a named realm without its file still
  fails, as it did); a realm whose entity cannot be read is a finding
  that names the realm and holds the cause (the error, the request that failed and
  what the tenant said, on one line), and the other realms are still pulled; every
  `${` in a file that a pull writes is escaped, so that a push reads it as text and
  fills only the names of the state that a person wrote there. The files are the
  ones that the command wrote, byte for byte, for the answers of its recordings.
- New in 5.x: `frodo.authn.settings.pullAuthenticationSettingsConfig` and
  `pushAuthenticationSettingsConfig` (the authentication settings of every realm:
  `realm-config/authentication`, which the config-manager commands call `authn`).
  They carry the logic that the commands had for this type, with the same requests
  (the list of realms, then the settings of each realm, and on a push one `PUT`
  for each file, with `_rev` left out) and the same file,
  `realms/<realm folder>/realm-config/authentication.json`, and differ in these
  ways. A realm that answers that the operation is not available in PingOne
  Advanced Identity Cloud (a realm that does not offer authentication settings) is
  now a `notice` finding, where the command counted the realm as a failure and
  ended with an error unless failures were allowed: a command line that moves to
  the function skips such a realm with a message and exits with 0. A secret is
  never written to a file in the clear and none is taken from one that a person
  wrote into it
  (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md,
  secrets are never exported in the clear): where the shared secret of the realm
  (`security.sharedSecret`) or of the defaults (`defaults.security.sharedSecret`)
  is not absent, `null`, `&{name}` or `{ "$string": "&{name}" }`, a pull writes
  the placeholder of a variable in its place and says so (a number gives the realm
  no file and a `refused` finding), and a push of a file that holds a value in the
  clear at one of the two places sends no request for it and fails with an error
  that names the place, where the command wrote and sent whatever the tenant or
  the file held (the answers of the recordings of the command hold `null` or the
  reference, so their files are unchanged). A push does not read the list of
  realms, it pushes the realm folders
  that the file set holds, in the order of the folders, and a file set without a
  `realms` folder gives no outcome and says nothing, where the command printed an
  error and ended with 1 (a named realm without its file still fails, as it did); a
  realm whose settings cannot be read is a finding that names the realm and holds
  the cause (the error, the request that failed and what the tenant said, on one
  line), and the other realms are still pulled; every `${` in a file that a pull
  writes is escaped, so that a push reads it as text and fills only the names of
  the state that a person wrote there. The set owns no folder, because the folder
  `realm-config` of a realm holds the files of other types. The files are the ones
  that the command wrote, byte for byte, for the answers of its recordings.
- New in 5.x: `frodo.authn.node.pullCustomNodesConfig` and
  `pushCustomNodesConfig` (the custom nodes, the node types of the node designer),
  `frodo.email.template.pullEmailTemplatesConfig` and `pushEmailTemplatesConfig`,
  `frodo.idm.config.pullEndpointsConfig` and `pushEndpointsConfig` (the custom
  endpoints), and `frodo.idm.config.pullSchedulesConfig` and
  `pushSchedulesConfig`. They carry the logic that the config-manager commands of
  frodo-cli had for these four types, with the same requests in the same order (a
  pull is the one list request of `readCustomNodes`, `readEmailTemplates` or
  `readConfigEntitiesByType`, but for the pull of the email templates that is
  given `select`, see below; a push is, for each custom node, the create request of
  `importCustomNodes` and, when the tenant answers that the node exists, its update
  request, and one update request for each email template, endpoint and schedule)
  and the same files: a folder for each object, `custom-nodes/nodes/<name>/`,
  `email-templates/<name>/`, `endpoints/<name>/` or `schedules/<name>/`, with the
  JSON `<name>.json` and the files of the texts that were taken out of it (the
  script `<name>.js`, and `<name>.groovy` for an endpoint of Groovy; the pages
  `<name>.<language>.html`, the messages `<name>.<language>.md` and the style sheet
  `<name>.css` of an email template). The text files are the ones that the commands
  wrote, byte for byte, and the JSON files are theirs too except for the escape of
  `${` that the first item below describes (the exports of fr-config-manager that
  these functions are tested against already hold the escaped form). The
  functions differ in these ways, so a command line that moves to them changes
  with them:
  - Every `${` in a JSON file that a pull writes is escaped (`\${`), so that a push
    reads it as text and fills only the names of the state that a person wrote
    there, where the commands wrote it as it was: a JSON file that a command wrote
    and that holds `${NAME}` is filled on a push, and fails when the state has no
    value for `NAME`. A pull of the same tenant therefore differs from what the
    commands wrote in every JSON value that holds `${` (the `_queryFilter` of the
    schedules `taskscan_activate` and `taskscan_expire` holds
    `${Time.nowWithOffset}` in the answer of the tenant and in the IDM export, and
    `\${Time.nowWithOffset}` in the export of fr-config-manager). The text files
    (the scripts, the pages, the messages and the style sheets) are written as
    they are, with no `${` escaped, and a push reads them as they are.
  - A pull and a push can be narrowed to one object, or to some, with `select`
    (see the entry on the selection of one object below). There is no filter for the
    names of the script files: a command line that has one keeps it. Of the commands
    only the one for email templates made another request when it was given a name:
    it read that one template by its id, where the function of 5.0.0-70 always reads
    the list, and the list leaves out the templates that the tenant gives as default
    templates, so the named read could also reach a template that the list does not
    return. From 5.0.0-71 the pull of the email templates takes `select`, the names
    of the templates to read: it reads each named template by its id, one request
    for each name, and no list (so it can also reach a template that the list leaves
    out).
  - What the commands left out without a word is a `not-of-type` finding with its
    reason, and the pull still owns its folder: an endpoint whose script is a file
    on the server, whose context is a text that starts with `util`, or that is
    `endpoint/linkedView`, and the settings of the scheduler (`scheduler`). An id
    that does not start with `endpoint/`, `schedule/` or `emailTemplate/` is a
    `not-of-type` finding too (the lists are read with a filter on the start of the
    id, which `endpointX` also matches); the commands took what follows the first
    slash of such an id for its name.
  - What cannot be written is a `refused` finding, with no file for that object, and
    the pull then owns no folder: an id that is not one name after the slash (a name
    that is empty, `.` or `..`, starts with `;` or `.;`, holds `/`, `\`, `?`, `#`,
    `%`, `${` or a control character, or starts or ends with a blank:
    `endpoint/a/b`, `endpoint/a?b`, `schedule/a#b`, `emailTemplate/a%b` and
    `emailTemplate/;semi` are refused; so is a custom node whose `_id` is not one
    name, `a?b-1` for the service `a?b`, while the display name that names the
    folder of a custom node is written as a file name, and `a?b` stays `a?b`), an
    endpoint whose script is not a text, a custom node whose script is not a text, a
    schedule whose script is not a text, an email template whose pages or messages
    are not an object of texts or whose style sheet is not a text, and an email
    template with a language that is not a name that a file can have or that is
    named `__proto__`. Of these the commands wrote an endpoint script that is not a
    text as the text `undefined` or as JSON, the script of a custom node that is a
    list as its elements joined by commas, the script of a schedule that is an
    object as a JSON file named for a script, the pages or messages of an email
    template that are a list as one file for each element, and the pages or messages
    that are a text as the file of the first letter, after which the command failed
    the template; and they took the part of an id between its first and its second
    slash for the name. For an id with `?`, `#`, `%`, a blank at an end or a leading
    `;` they wrote a folder and its files as well, with the name as it was
    (`endpoints/a?b/a?b.json`), and they wrote a custom node with such an `_id` to
    the folder of its display name.
  - A push refuses with no request a file whose `_id` is not the id of the type
    (`endpoint/<name>`, `schedule/<name>` and `emailTemplate/<name>` with one name
    after the slash, one name for a custom node, and none holds `${`), where the
    commands sent what the file held under the id that it named (a PUT for
    `endpoint/a?b`, `schedule/a%b` and `emailTemplate/ lead` as well, and a POST
    for a custom node whose `_id` was `a?b-1`). The later of two folders that hold
    one `_id` fails, where the commands let the later replace the
    earlier (a custom node was written twice).
  - A push writes in the order of the folder names (by code unit), where the
    commands wrote in the order in which the file system lists the folders. Only a
    folder is an object: a file that lies in the folder of a type is ignored, where
    the commands took it for a folder and failed it (the command for schedules
    skipped it); a folder of the schedules that holds no JSON of its own is skipped
    as it was, and every other type fails it.
  - The script of a custom node is the file `<folder>.js` of its folder, whatever
    the `script.file` of its JSON says, as the command read it. Every other
    reference to a text file is read only when it is the one that a pull wrote: a
    `file` that a placeholder made or that holds a placeholder is refused with no
    request, where the commands filled the placeholders and read the file that the
    result names (a `file` that leaves the folder of the object, `../x` or an
    absolute path, was refused by the commands as well). The JSON has its
    placeholders filled. The text of a file of a custom node is read as it is; in
    the script of an endpoint or a schedule a name that the state holds is filled,
    once (see the entry on the push of an IDM config entity).
  - A schedule whose script is a file on the server (its JSON holds a `file` and no
    `source`) is pulled as its JSON alone, with that reference, and a push of the
    folder looks for the file below the folder of the schedule and fails the folder
    when it is not there, as the command did; it is not a `not-of-type` finding, as
    an endpoint with a `file` is.
  - A push gives an outcome for each folder, and one that cannot be used (it holds
    no `_id` that is a text, a file is missing, a text is not JSON once the
    placeholders are filled) is the error of its outcome, and the other folders are
    pushed. An email template that Cloud protects is an outcome with `skipped` and
    no error. A file set without the folder of the type gives no outcome and says
    nothing, where the commands printed an error and ended with 1.
  - Two names that one file system takes for one (they differ only in case or in
    the form of Unicode) are reported as a collision for the later id, in the
    order of the ids and not of the answer of the tenant, and no file is written
    for it. A pull in which an object could not be written owns no folder: the set
    lacks the folder of that object, and a caller that cleans an owned folder would
    remove it.
  - A key named `__proto__` in an entity is not written to its JSON file: the
    writer of the JSON files, which every pull shares, sorts the keys by assigning
    them, and an assignment to `__proto__` sets the prototype of the copy and not a
    key. An email template with a language named `__proto__` in its pages or
    messages is refused for that reason, by a pull (a `refused` finding and no file
    for the template, where its page would have been written to a file that nothing
    refers to) and by a push (an error for its folder and no request, where the page
    would not have been sent).

- A pull and a push of the custom nodes, the custom endpoints, the schedules, the
  UI locales and the internal roles, and a push of the email templates, can be
  narrowed to one object, or to some, with the new argument `select`, a value of
  the type `ObjectSelector`: exactly one of `{ id }` (the `_id`), `{ name }` and
  `{ prefixes }` (on the facade, after `reader` for a push). The name is the display
  name of a custom node, the name of an internal role, and the part of the id after
  `endpoint/`, `schedule/`, `uilocale/` or `emailTemplate/` for the others. Without
  it nothing changes. A command line that narrowed by itself changes with it in
  these ways:
  - A pull sends the requests of the pull of every object, keeps the files of the
    selected objects, byte for byte, and owns no folder. Its findings are the ones
    about the selected objects, and include a `collision` in which another object
    lost its file or folder name to a selected one. A list that holds no object
    with the id or the name is one `unreadable` finding (`the list holds no ...`).
    An internal role that was selected and grants no privilege, when that leaves
    nothing else to say, is a `notice`, so that a command does not have to read the
    roles a second time to tell it from a role that does not exist.
  - A push matches the object that a file or a folder holds, with its placeholders
    filled, before anything else of it is checked, and does not use any other: no
    outcome, no request, no text file read. A locale or a role file whose `_id` or
    name is made by a placeholder is matched as it is filled, and one that is JSON
    only once it is filled is written only when it holds the selected object, where
    the commands read such a file as one that they could not parse and pushed it
    whatever it held. A file or a folder that cannot be read as an object stays a
    failure, also next to the selected object, except for the email templates,
    whose push leaves such a folder alone (`skipped`) when a selected template was
    found in another one. A locale or internal role file that cannot be filled, and
    is as it is written the file of another object, is left out, and so is a locale
    file whose JSON is a number, a text or `null`.
  - When nothing holds the object that an id or a name selects, there is one
    outcome more, with an error (`No folder of the folder ... holds the ... that was
    selected.`, `No file` for a locale or a role) whose id is that id or name, also
    when other files failed.
  - A push of email templates with `select` refuses every folder that holds a
    selected id which another folder holds too, as the command did; without
    `select` it refuses the later one only, as before.
  - The filter for the names of the script files stays with the caller: it can give
    the push a reader that lists only the folders that it keeps.

- A pull and a push of the organization privileges, the secret mappings, the
  remote proxies, the connector definitions, the connector mappings and the
  managed objects take `select` too (the `ObjectSelector` of the entry above),
  after the other arguments: `pullSecretMappingsConfig(realm?, select?)`,
  `pushConnectorMappingsConfig(reader, replaceAll?, select?)` and so on. `{ id }`
  and `{ name }` match the `_id` of an organization privileges entity and of a
  secret mapping, and the `name` of a mapping and of a managed object type; the
  name of a remote proxy and of a connector definition is the part of its `_id`
  after `external.idm/` or `provisioner.openicf/`. Without it nothing changes. A
  pull sends the requests of the pull of every object, keeps the files of the
  selected ones, byte for byte, and owns no folder; a push uses the files of the
  selected objects only. A command line that narrowed by itself changes with it in
  these ways:
  - The findings of a pull about a selected object have its `name`. A selected
    object that the tenant does not have is one `unreadable` finding (`the list
    holds no ...`). The secret mappings are pulled by realm: each realm that was
    read and has no such mapping has one (`the realm has no object with this id`,
    or `... with this name ...`), also when another realm gives its file.
  - A push leaves a file or a folder that cannot be read as an object alone
    (`skipped`) when the selected object was found in another one, and fails it
    when none was. It refuses every selected file or folder that holds an id (a
    name, for mappings and managed objects) that another selected one holds. When
    nothing holds the selected object there is one outcome more with an error; for
    the secret mappings that is one outcome for each realm that has none, so the
    object was found when any realm has its outcome.
  - `select` cannot be combined with `replaceAll` (mappings and managed objects):
    the call is rejected with nothing listed or read, because the replacement
    would delete everything that the selection does not name.
  - A push of managed objects with `select` leaves a folder that holds no JSON of
    its name alone (`skipped`); without `select` it stays a failure.
- <a name="script-files-stay-in-folder"></a>A push of the connector mappings, of the managed objects and of the
  applications refuses a mapping or a type with a script (`text/javascript` with a
  `file`) whose `file` leaves its folder: it goes up out of the folder, is
  absolute, starts with a drive letter, or is a value other than a text, such as a
  number or a list. Such a reference was sent to the tenant as it was, where the
  commands refused it. A reference that stays in the folder (`script/x.js`) is
  sent as before, and so is a `file` that is empty, `null`, `false` or `0`.

- New in 5.x: `frodo.idm.connector.pullConnectorDefinitionsConfig` and
  `pushConnectorDefinitionsConfig` (the connector definitions),
  `frodo.idm.remoteProxy.pullRemoteProxiesConfig` and `pushRemoteProxiesConfig`
  (the remote proxies, Cloud only), and
  `frodo.idm.mapping.pullConnectorMappingsConfig` and
  `pushConnectorMappingsConfig` (the connector mappings). They carry the logic that
  the config-manager commands of frodo-cli had for these three types, with the
  files that the commands wrote: `sync/connectors/<name>.json`,
  `remote-proxies/<name>.json`, and for each mapping a folder
  `sync/mappings/<name>/` with `<name>.json` and one `<name>.<member>.js` for each
  script of the top level of the mapping. The functions differ in these ways, so a
  command line that moves to them changes with them:
  - A secret is never written to a file in the clear, and a pull does not refuse
    an object for it. The values that are replaced by a reference to an ESV are: a
    text that is not empty and not a reference, a reference with a default
    (`&{name|value}`), in a member called `key`, `secret`, `password`,
    `sharedKey` or `clientSecret` (in any case, with or without `_` and `-`) of a
    remote proxy at any depth and of the properties of a connector
    (`configurationProperties`); and every value that the tenant has encrypted, an
    object that has `$crypto` as a member (the closed shape that IDM writes, or
    anything else with that member, whatever else it holds), of a connector or a
    remote proxy, at any depth and under any name. A member with one of those names that holds a list
    or an object is a secret as a whole: every text in it, at any depth and
    whatever it is called, is replaced (the name of the member or the number of
    the entry goes on in the place of the reference, for example
    `&{esv.connector.zion.password.0}`), and an object in it that has `$crypto` as
    a member is replaced as a whole, whatever else it holds. The reference is
    `&{esv.connector.<name of the connector>.<place of the value>}` for a connector
    and `&{esv.remote.proxy.<name of the proxy>.<place of the value>}` for a remote
    proxy, in lower case; a name that repeats or is longer than 100 characters ends
    with a checksum. Each reference is a `notice` finding that names the place and
    the reference, never the value, and a name of a member in the place is written
    with a control character, a format character (an override of the direction, a
    zero width space) and a line or paragraph separator as an escape (`\u202e`):
    an ESV with that name has to hold the value before the file is pushed, because
    a push asks the tenant whether the ESV of a reference exists and refuses the
    object when it does not (see the bullet on the guard below). A pull of connector
    definitions wrote the values as the tenant
    answered them (an encrypted value, or a text); a pull of the mappings looks for
    no secret and changes none.
  - A remote proxy whose `instanceUrl` or `tokenEndpoint` has the host written out
    is pulled as it is and gets a `notice` finding: the same file goes to that host
    on every tenant that it is pushed to. A remote proxy with a name that IDM
    cannot read back (not 1 to 100 characters of letters, digits, `.`, `_` and
    `-`, starting with a letter or a digit) is a `refused` finding and is not
    written, where the commands left it out with a warning, and the pull then owns
    no folder.
  - A pull in which a connector definition, a remote proxy or a mapping could not
    be written (a `refused`, `collision` or `unreadable` finding) owns no folder,
    so that a caller that cleans an owned folder cannot remove the file of the
    object that the pull lacks. An entity that is not of the type (the connector
    servers among the connector definitions) leaves the folder owned.
  - A push of remote proxies checks and writes each file on its own: a file that
    fails is the error of its outcome and the others are written, where
    `importRemoteProxies` checks every file first and sends nothing when one is
    bad. A push of connector definitions does the same. A failed write keeps its
    error without the request, so that the bearer token and the body, which holds
    the secrets, are not in it.
  - A pull and a push can be narrowed with `select` (see the entry on the
    selection of one object), which reads as a pull of every object does. A pull of
    one connector or one remote proxy by
    its name was a read of that object (`GET config/provisioner.openicf/<name>` or
    `GET config/external.idm/<name>`); it is now the one list request, and the
    recordings of a command line that pulls one object by its name have to be
    made again.
  - The order of the mappings of the `sync` configuration is not kept: the
    folders have no order, and a push writes the mappings in the order of the
    names of their folders. `syncAfter` is what orders the run of mappings.
  - By default a pull of the mappings reads them as `readMappings` does: the
    entries of the `sync` configuration and the configurations `mapping/<name>`,
    with the `_id` and the `syncAfter` that the library derives (two requests).
    With `legacyOnly` it reads the `sync` configuration only, one request, and
    writes each entry as it is stored. A new and a legacy mapping with one name
    are a `collision` and the legacy one is written.
  - A push of the mappings writes each one and deletes none: a legacy mapping is
    one read and one write of the `sync` configuration as it is stored, with the
    mapping put in the place of the entry that has its name or added at the end,
    and every other entry and every other property written back as it was read
    (no `_id` and no `syncAfter` is added to another entry), as the per-mapping
    write of the commands (`importSubConfigEntity`) did. A new one (`_id`
    `mapping/<name>`) is one write of its own. `updateMapping`, which derives the
    `_id` and `syncAfter` of every entry and keeps no other property of `sync`, is
    not what the push uses and is not changed here.
  - The file set that a default pull of the mappings gave is not what is stored:
    it holds in every JSON the `_id` and the `syncAfter` that the library derives
    from the place of each entry (the names of the entries before it). The default
    push writes the mapping of a file as the file holds it, so with such a file set
    every mapping that it holds is written with the derived values, and they
    replace a `syncAfter` that was stored for it. The file set that is pushed back
    unchanged, as a command line that reads the `sync` configuration stored does, is
    the one that a pull with `legacyOnly` gave.
  - A push of these three types is checked for the ESVs that each object names,
    before the object is written, as the item on the pushes of a file set above
    says: a connector definition, a remote proxy or a mapping that names an ESV
    (`&{esv.<name>}` with no default, which the references of a pull are) that the
    tenant does not hold is the error of the outcome of its file or folder, with
    the code `ESV_PLACEHOLDER_UNRESOLVED` (`ESV_PLACEHOLDER_UNVERIFIED` when the
    ESVs cannot be read), and no request writes it, and the others are written. So
    the files that a pull wrote for a connector or a remote proxy that holds a secret
    can be pushed once an ESV exists for each reference that they hold. A name that
    the filling of a placeholder builds is checked and never named in the error. With
    `replaceAll` every mapping is checked before the one request, and when one is
    refused nothing is sent: it has the error, and each of the others the outcome
    that nothing was sent. A push whose files name no ESV sends no request for the
    ESVs.
  - A push of the mappings with `replaceAll` sends one `PUT config/sync` with the
    legacy mappings of the file set and DELETES every legacy mapping that the file
    set lacks, and every other property of the stored `sync` configuration. A file
    set that holds the folders of applications (the mappings that an application
    owns are in the `sync` configuration too) must be pushed WITHOUT `replaceAll`.
    The replacement is refused, and nothing is sent, when a folder cannot be read
    or used, when a folder is a new mapping, and when the file set holds no mapping
    (the call is rejected). The body is what
    the JSON files hold: a file set that a pull gave without `legacyOnly` holds
    the `_id` and the `syncAfter` that the library derives in every JSON, and the
    replacement writes them into every entry of the stored configuration, so the
    pull that feeds a `replaceAll` push is the one that passes `legacyOnly` (the
    same holds for the default push, see above).
  - A script of a mapping is read back only when it is a reference to a file of
    the folder at the top level of the mapping (`{ "type": "text/javascript",
    "file": "<name>.<member>.js" }`); a reference to a file of the server passes
    as it is, one that leaves the folder of the mapping refuses the mapping, and a
    reference to a file of the folder below the top level is refused, where the
    commands read a reference at any depth.
  - Every `${` in a JSON file that a pull writes is escaped (`\${`), and a push
    reads it as text, as for the types above.
  - The three types are in the registry (`connector-definitions` 350 for a pull
    and 40 for a push, `remote-proxies` 200 and 180 on Cloud only,
    `connector-mappings` 370 and 50) and are left out of MCP for now.

- New in 5.x: `frodo.theme.pullThemesConfig` and `pushThemesConfig` (the themes of
  every realm), and `frodo.service.pullServicesConfig` and `pushServicesConfig` (the
  services of Access Management of every realm, with their next descendents). They
  carry the logic that the config-manager commands of frodo-cli had for these two
  types, with the files that the commands wrote: `realms/<realm>/themes/<name>/` with
  `<name>.json` and the pages that are taken out of the theme (a page that is a text
  is `<member>.html`, a page that is an object of texts is `<member>/<locale>.html`;
  the two script tags are written as text and not as base64), and
  `realms/<realm>/services/<id>.json` with the next descendents of a service in
  `realms/<realm>/services/<id>/<descendent id>.json`. The functions differ in
  these ways, so a command line that moves to them changes with them:
  - The themes of a realm are written with one request: the tenant keeps the themes
    of every realm in one document, so a push reads it once and writes it once for
    each realm, however many themes the realm has. A write that fails is the error
    of every theme of that realm, and a theme that names an ESV that the tenant does
    not hold is refused and the other themes of the realm are written.
  - A theme with no `_id` that is a text is not pulled (an `unreadable` finding) and is
    a failed outcome in a push, where `frodo.theme.exportThemes` made an id for it. A page ends with a
    newline in its file, and a push keeps it: the first push after a pull adds that
    newline to every page that the tenant held without one (also a page that is not a
    script tag), and the two script tags that the tenant holds as base64 become the
    base64 of the text with that newline. The commands did the same; the next pull and
    push change nothing more.
  - Two themes whose names are one file name, two services or next descendents whose
    ids are one, and two realms whose folders are one (on a file system that ignores
    case) are not both written by a pull: the first is written and the later one is a
    `collision` finding. The commands wrote the later one over the first, with no word
    of it. In a push, two files that hold
    one theme `_id` are not both written either: the first is written and the second
    is a failed outcome that names it, where the commands wrote the last.
  - A realm folder that holds no theme file is left alone: no request is sent for it and
    it gives no outcome, where the commands read the theme configuration and wrote it
    back unchanged.
  - The `_type._id` of a service and the `_id` and `_type._id` of a next descendent are
    put into the path of a request, so a push refuses (a failed outcome for its file,
    no request) an id that is not one name: `.` or `..`, an id that begins with `;`,
    holds `/`, `\`, `?`, `#`, `%`, `${` or a control character, or begins or ends
    with a blank. A next descendent that is refused keeps its whole service from being
    written, with the other next descendents of the service. A pull judges the same ids
    with the same rule and does not write a file for one: it is a `refused` finding for
    the service or the next descendent (the other services and descendents are
    written, and the folder of the realm is not owned by the pull), so that a file that
    a pull wrote can always be pushed. The commands wrote a file for such an id and sent
    it as it stood, as more segments of the path or as a query. Ids that a tenant has
    (`Neo Portal`, `a.b-c_d:e`) are not changed.
  - The id of a service is the id of its type (`_type._id`): the tenant answers an empty
    `_id`. `location` is left out of the file, and the `DataStoreService` is never
    written (a `notice` finding). A service that the tenant
    says is not available on this deployment is left out and nothing is said of it. Any
    other failure to read one service is an `unreadable` finding for it, the other
    services are pulled and the folder of the realm is not owned by the pull; the
    command failed the whole realm.
  - A service file that holds a `nextDescendents` member is refused, unless the member
    is an empty list: the next descendents are the files of the folder of the service.
    An empty list is accepted and ignored (the files that the commands wrote can hold
    one), so the file is pushed as it would be without the member, and the descendents
    of its folder are still written; any other value (a list that is not empty, `null`,
    an object, a text, a number, a boolean) is refused. A folder of next descendents
    that has no file for its service is an error of its own, and nothing is sent for
    it. A push of a service is not atomic (the service, then each next descendent, as
    `importService` does), and a failure in the middle is the failed outcome of that
    service.
  - Neither type has the options `clean` or `overrides`. Neither type replaces a
    secret: a member of a service whose name is a secret is written as the tenant
    holds it (see https://github.com/rockcarver/frodo-lib/issues/1303).
  - A pull and a push can be narrowed to one theme or service, or to some, with the
    new argument `select` of `pullThemesConfig`, `pushThemesConfig`,
    `pullServicesConfig` and `pushServicesConfig` (on the facade, after `realm`, and
    as the functions of the module), a value of the type `ObjectSelector` (exported
    from the package root). The themes take exactly one of `{ id }`, `{ name }` and
    `{ prefixes }` as the scripts do; the services take `{ id }` only (the id of the
    type of the service, which is what the list of the tenant names it by), and
    refuse the other two as a selection that this type does not take. Without it
    nothing changes. A pull of themes sends the requests of the pull of every theme
    and keeps the folders and the findings of the selected themes; its findings have
    the `name` of the theme when it has one, and the file set owns the folder of each
    theme that was written and no other, so that a caller that cleans owned folders
    does not remove the themes that were left out. A pull of services reads the list
    of services of each realm and then only the selected service and its next
    descendents (a service that was not selected is not read, so it cannot collide
    with the selected one, and the file set owns no folder); a realm that was read
    and lists no service with the id is an `unreadable` finding. A push reads and
    fills every file and folder as it does for every object, and matches the object
    that a file holds: only a selected theme or service has its pages or next
    descendents read, its ESVs checked and is written (the themes of a realm with
    the same one write, which removes no other theme of the realm; a selected theme
    that is the default theme makes the others of its realm not default, as it does
    when every theme is pushed), and the files of the others have no outcome. A
    file that cannot be used is the error of its outcome, unless the selected
    object was found in another file of its realm: its outcome is then `skipped`.
    A realm that has no file for the id or name that was selected, and no file
    that failed, has one outcome whose error says so and whose id is the realm
    folder. A selection that is refused is one `refused` finding of a pull, which
    sends nothing, and the error of a push, which lists and reads nothing, as it is
    for the scripts.
  - `pushThemesConfig` and `pushServicesConfig` have the new last argument
    `realmOrder`, `'realm-name'` (the default) or `'folder-name'`, which is the order
    in which they visit the realms that the file set has folders for when no one
    realm was asked for: the order of the names of the realms, in which the root
    realm of a deployment that is not Cloud comes first, or the order of the names of
    the folders below `realms`, in which the folder `root` is where its name puts it.
    It changes the order of the outcomes and of the requests and nothing else; the
    default is the order that the push has always had (the documentation said that
    it was the order of the realm folders, which it was not), and a text that is
    none of the two is refused before a folder is listed or read.
  - The two types are in the registry (`themes` 290 for a pull and 220 for a push,
    `services` 270 and 270) and are left out of MCP for now.

- New in 5.x: `frodo.service.pullCorsConfig` and `pushCorsConfig` (the global CORS
  configuration: the global service `CorsService` of Access Management with its
  configurations, and the IDM configuration `servletfilter/cors`). They carry the logic
  that the config-manager commands of frodo-cli had for this type, with the file that
  the commands wrote: `cors/cors-config.json` with the members `corsServiceGlobal`,
  `corsServices` and `idmCorsConfig`. Against a fake tenant, for a pull and for a push
  on Cloud, ForgeOps and a classic deployment, the bytes of the file and the bodies of
  the writes are the ones of the commands, with these differences, so a command line
  that moves to the functions changes with them:
  - A pull reads the one service `CorsService` (the entry, and its next descendents
    with a second request) and then the IDM configuration. The commands listed every
    global service, read each of them with its next descendents, and picked the CORS
    service out of them, so an unrelated global service that could not be read failed
    the pull, and a pull made one request for the list and two for each service. A
    deployment without IDM (a classic one) is never asked for the IDM configuration,
    and the member is `{}`, as before. A part that cannot be read (the service or the
    IDM configuration is not there, a read fails, or the service holds something that
    a push would refuse, see below) is an error that names the part and writes no
    file, as the commands did not write one either; the message names `CorsService` or
    the IDM configuration `servletfilter/cors` where the commands said that the service
    was not found or that a config entity could not be read.
  - The file escapes a `${` in a text (it is written `\${` and a push reads it back as
    the text `${`), as every file of a file set does. The commands wrote the `${` as it
    was, so that a push filled it as a placeholder. A text without `${` has the same
    bytes as before. An escaped `${NAME}` stays text in both parts.
  - A pull refuses what a push would refuse for the service part (an entry that is not
    of the type `CorsService`, a configuration without an `_id` or a `_type._id` that is
    one name, two configurations with one `_id`), so that a file that a pull wrote is
    never refused for its service part. A `nextDescendents` member of the entry is not
    refused by a pull: it is taken out, as the configurations are the list; a push
    refuses it (see below). The IDM part is another matter: the member of a file that a
    pull of a deployment without IDM wrote is `{}`, and a pull of a tenant whose filter
    holds no `initParams` object writes that filter as it is; a push to a deployment
    that has IDM refuses both (see below). The commands wrote such a file and sent it as it
    stood.
  - A push writes the two parts one after the other (the IDM configuration, then the
    entry of the service, then each configuration) and each part has an outcome of its
    own (`servletfilter/cors` and `CorsService`): a part that fails does not stop the
    other. The commands stopped at the first failure, so a failed write of the IDM
    configuration left the service unwritten. A failure is the error of the outcome, as
    data, without the request that failed (the request holds the bearer token and the
    body); the commands printed it and returned `false`. A file that is not there, is
    not JSON or is not an object is one outcome with the path of the file and nothing
    is sent.
  - On a deployment that has IDM, an IDM part that is missing, is `{}` (what a file
    pulled from a classic deployment holds, so that this file pushed to Cloud gives an
    error for the IDM part and writes the service), is not an object, holds another
    `_id` than `servletfilter/cors`, or holds no `initParams` that is an object (an
    empty one counts as an object) is the error of its outcome and nothing is sent to
    IDM, and the service is still written. The filter is written whole, and one without
    `initParams` would leave the tenant with a filter that has lost its allowed
    origins. The commands sent the write to the config entity
    that the member `_id` named, and `undefined` for a file with `{}` (the request
    went to the path `/openidm/config/undefined`), failed with a type error for a
    file with no such member, and sent a filter without `initParams` as it stood.
  - A push deletes nothing and writes each part whole, as the commands did: the filter
    and each configuration that the file holds replace what the tenant has (a member
    that the file lacks is gone from the tenant's copy, and an `acceptedOrigins` that is
    empty empties it), and a configuration that the tenant has and the file lacks is
    left as it is.
  - A classic deployment is never sent the IDM part, as before. When the file holds a
    filter, the push says so in one outcome with `skipped`, where the commands said
    nothing; a file with `{}` or no filter has no outcome for it.
  - The id of the service is the id of its type, `CorsService`, and the push checks the
    entry and each configuration before its first request: the entry is an object whose
    `_type._id` is `CorsService` and that has no `nextDescendents` member (the
    configurations are the list `corsServices`), `corsServices` is a list, each
    configuration has an `_id` and a `_type._id` that are one name (not empty, not `.`
    or `..`, no `/`, `\`, `?`, `#`, `%`, `${`, control character or lone surrogate, no
    `;` at the start of the name, also after `.` or `..` (`.;x`, `..;x`) and after
    blanks, no blank at either end: a space or another Unicode separator such as the
    no-break space), and no `_id` is used twice. A file that fails a check is the error
    of the outcome of the service, and the IDM part is still written. The commands took
    the id of the service from the file (a file that named another type wrote that
    service), replaced a `nextDescendents` member of the entry with the list, and put
    the ids into the path of a request as they were (`a/b` was two segments).
  - A file whose `corsServices` is missing, `null`, an object or a text is refused for
    the service part (the message says that the file holds no list of the
    configurations of the global service `CorsService`), and the IDM part is still
    written. The commands sent the entry alone, with no configuration, for such a
    file.
  - A pull leaves out a `location` member of the entry (the commands kept it in the
    file). The answer of a real tenant has none on the global entry, so a file that a
    pull makes from a real tenant does not change.
  - `enabled` is sent as the file holds it, `false` included, and nothing is retried
    without it: a tenant that refuses an entry that is disabled (a 400 on Cloud, see
    the item on `enabled` above) gives a failed outcome for the service, and the
    configurations after the entry are not written. A file that has no `enabled` (one
    that the commands wrote for a tenant that does not return it) is sent without it,
    and the entry is never sent with its `_rev`.
  - The type has no options (no `select`, no `clean`, no `overrides`, no per-part
    callback), and the findings of a pull are always empty. The order of the
    configurations in the file is the order that the tenant gave them.
  - The type is in the registry (`cors` 60 for a pull and 70 for a push, for Cloud,
    ForgeOps and a classic deployment) and is left out of MCP for now. A push changes
    who may call the tenant from a browser: read the file before pushing it.

- New in 5.x: `frodo.idm.managed.schema.pullManagedObjectsConfig` and
  `pushManagedObjectsConfig` (the managed objects of the tenant, one folder for each
  type). They carry the logic that the config-manager commands of frodo-cli had for
  the managed objects, with the files that the commands wrote:
  `managed-objects/<name>/` with `<name>.json` (the type without its `_rev`), one
  `<name>.<member>.js` for each script that is a member of the top level of the type,
  one `<name>.actions.<action>.js` for each script of an action, one
  `<name>.<property>.<hook>.js` for each script that is the hook of a property
  (`onStore`, `onRetrieve` or `onValidate`), and, for the custom relationships,
  `schema/<name>.schema.<property>.json`. The functions differ in these ways, so a
  command line that moves to them changes with them:
  - **A push with `replaceAll` DELETES every managed object type that the file set
    lacks from the tenant, and it has never been observed on a PingOne Advanced
    Identity Cloud tenant.** It sends one write of the whole managed configuration:
    the types of the files, and nothing else. Without the option (the default) a push
    merges: it reads the managed configuration and writes it back with one type of
    the files, one type after the other, so that nothing is deleted and a type that
    fails does not stop the others. A merge of N types is N reads and N writes of the
    managed configuration, and a second push of the same files writes again: nothing
    is compared with the tenant first. A merge refuses the managed system types
    `svcacct` and `teammember` (no write is sent for them); a replacement may write
    them, because it is the replacement of the whole configuration. A replacement is
    all or nothing: it sends no write, and every folder has an outcome that says so,
    when a folder cannot be used (see below), when the name of a type is not one name
    that a request can carry, when a type names an ESV that the tenant does not hold,
    when a file of the schema of a custom relationship cannot be used (it cannot be
    read, does not hold a JSON object, has a property that is not one name, or names
    an ESV that the tenant does not hold: that file has the error), and when the file
    set holds no type at all (which would delete every type). When every folder can be
    used and every name is one name, a type or a file of the schema that names an ESV
    makes the replacement read the ESVs first (the two requests); a folder that cannot
    be used, or a name that is not one name, ends it before with no request at all.
    The commands sent the file set, and then failed the file, for two of these: a
    schema file that is not a JSON object and a property that is not one name. They
    checked no ESV, so for an ESV that the tenant lacks they sent both writes with the
    placeholder as it stands (a schema file that cannot be read, or that is not JSON,
    sent nothing in the commands either). When the one write has been sent, a write of
    a file of the schema that the tenant then refuses is the error of that file alone,
    and the types stay replaced.
  - The pull reads one configuration, `managed`. The option `customRelationships`
    (off by default) also writes the schema of the custom relationships: it reads
    the configuration `repo.ds` first, and then the schema of each property that the
    repository maps as a reference to a custom attribute (`fr-idm-reference-`), one
    request for each. A `repo.ds` that cannot be read is an error and no file set; a
    schema that cannot be read (or that is not a JSON object) refuses its type alone,
    with a `refused` finding, and the folder of the managed objects is not owned by
    the pull. A property whose name is not one name of a request (it holds `/`, `\`,
    `?`, `#`, `%`, a control character or a lone surrogate, is `.` or `..`, has no
    name before a `;`, starts or ends with a blank, or is any other name that
    `isRequestSegment` refuses) refuses its type the same way and sends no request
    for it, where the commands put the name in the path of the request. A push writes the files of the schema after the configuration, one
    write for each, and does not try one for a type that was not written.
  - An entry of the managed configuration that has no `name` that is a text is not
    pulled (an `unreadable` finding), where the commands wrote
    `managed-objects/undefined/undefined.json`. Two entries that have one name are
    not both written: the first is written and the later one is a `collision`
    finding, where the commands wrote the later one over the first. A type that has
    no `schema.properties`, or a property that is `null` or not an object, is
    written like any other, where the commands failed it (a `null` property made
    them crash).
  - Two names that differ only in the Unicode normalization (`é` as one character or
    as `e` and a combining accent) are one folder name on some file systems: the one
    that sorts first is written and the other is a `collision` finding. A type whose
    name is not one name that a request can carry (the rule of the push below: `a/b`,
    `%2f`, `a%`, `?`, `#`, a backslash, `;x`, a blank at either end, and the others) is
    a `refused` finding that says so, with and without `customRelationships`, and has
    no folder, where the commands wrote a folder for it (`a%2Fb` for `a/b`), so that a
    pull never writes a folder for a name that a push refuses (the managed system
    types `svcacct` and `teammember` are the exception: a merge refuses them and a
    pull writes them, as the commands did; with `customRelationships` a pull leaves
    one out with a `refused` finding when it has a custom relationship, as the
    commands did too); no request for a schema is sent for it. A name that holds a
    control character or a lone surrogate is a `refused` finding with its own words
    and has no file.
  - A script whose `source` is neither a text nor a list of texts refuses its type at
    a pull (a `refused` finding and no file for it). With `customRelationships`, a
    `repo.ds` that has no `genericMapping`, no mapping of a type or no `properties`
    for it is no failure: the types are pulled without files of relationship
    schemas. A tenant with no type (an empty list) gives a file set with no file that
    owns the folder `managed-objects`, so that the folder is created empty.
  - A push refuses a type alone (an error for its folder and no request) when the
    JSON of its folder is not an object, holds no `name` or a `name` that is not a
    text, or holds a name that an earlier folder holds (the later folder is
    refused), where the commands sent them. The `name` of a type is the name that a
    request carries, so a `name` that is not one name is refused in a merge and in a
    replacement the same way: an empty name, `.`, `..`, a name that holds `/`, `\`,
    `?`, `#`, `%` (so `a%2f` too), a control character or a lone surrogate, a name
    that has no name before a `;` (`;x`) or that starts or ends with a blank, or any
    other name that `isRequestSegment` refuses. The commands wrote a type with such a
    name. A replacement that refuses one folder sends no write.
  - A push ignores a file in `managed-objects` that is not a folder, and a file in
    the folder `schema` of a type that is not named
    `<folder name>.schema.<property>.json`.
  - A script that has both a `file` and an inline `source` is pushed as it stands,
    with both members.
  - A push checks the ESV placeholders in a merge too, not only in a replacement: when
    a type or a file of the schema names an ESV, it reads the ESVs of the tenant with
    two requests (`GET /environment/variables` and `GET /environment/secrets`) once
    for the whole push, the first time a type or a file of the schema names an ESV
    (so a type that comes before it and names none is written before the two reads,
    and stays written, as every type is its own outcome), and refuses a type or a
    file that names an ESV that the tenant does not hold. In a replacement the check
    of every type and file is made before the one write. No request for the ESVs is
    sent when no file names one.
  - A script whose `source` is a list of lines is written to its file with the lines
    joined by a newline, and a push puts the text back as a text, so that the first
    push after a pull changes such a source to a text (with the newline that the file
    ends with).
  - A push reads a reference to a file only at the three places that a pull writes
    one. A reference to a file of the folder anywhere else, and a reference to a file
    that is not there, refuse that type alone (an error for its folder and no
    request), where the commands left the reference as it was. A reference to a file of
    the server (`{ "type": "text/javascript", "file": "roles/onDelete-roles.js" }`)
    passes untouched, in a pull and in a push, and is never looked for in the folder.
    A push refuses a type whose reference leaves its folder.
  - Each type is its own outcome, in the order of the names of the folders: a failure
    of one type is its error and the others are written. The id of the outcome of a
    schema file is `<type>/schema/<file name>`.
  - Every `${` in a JSON file that a pull writes is escaped (`\${`), and a push reads
    it as text; the text of a script is written and read as it is.
  - A key named `__proto__` in a type is not written to its JSON file (see the email
    templates above for the reason).
  - The type is in the registry (`managed-objects` 160 for a pull and 150 for a
    push) and the two functions are left out of MCP for now.

- New in 5.x: `frodo.authn.journey.pullJourneys` and `pushJourneys` (the journeys of
  every realm, or of one realm). They carry the logic that the config-manager
  commands of frodo-cli had for the journeys of a realm, with the files that the
  commands wrote: `realms/<realm>/journeys/<id>/<id>.json` for the tree,
  `realms/<realm>/journeys/<id>/nodes/<display name> - <node id>.json` for each
  node, and the inner nodes of a page node in
  `.../nodes/<display name> - <node id>/<display name> - <inner node id>.json`.
  They have no `Config` in their names, so that they sit beside `exportJourneys` and
  `importJourneys`. In 5.0.0-77, the first release that had them, a pull was
  `exportJourneys` with no dependencies (no scripts, themes, e-mail templates, SAML
  entities, social identity providers or custom nodes), and a push was
  `importJourneys` with no dependencies, with the ids of the nodes kept and with the
  journeys validated; the functions had no `select` and no `dependencies`. The next
  item tells what they take since, and that what they do by default changed: they
  now also pull and push the scripts that the journeys name. What follows holds in
  5.0.0-77 and, but for the scripts, in the releases after it. The functions differ
  from the commands in these ways, so a command line that moves to them changes with
  them:
  - A journey that cannot be read does not stop the others. When a node of its tree
    cannot be read (a node that the tenant does not have is the usual case) the pull
    gives one `unreadable` finding for the journey, which has the id of the journey
    and the ids of the nodes in its message, and no files for it; the other journeys
    are pulled, and the folder of the realm is not owned by the pull. A journey whose
    validation finds anything is pulled all the same, with one `notice` finding that
    counts its errors and its warnings.
  - A push gives one outcome for each folder of a journey. A journey that does not
    validate (a node that its tree names is missing, a connection leads nowhere) is a
    failed outcome whose cause holds the validation errors of the import, and nothing
    of it is written; a journey that needs a journey that is neither installed nor in
    the files fails alone; a failed write is the error of its journey, without its
    request (the request holds the bearer token and the body). The other journeys are
    written, whatever the order of the folders: the import writes a journey that is
    needed before the journey that needs it. A realm folder that holds no folder of a
    journey is left alone: no request is sent for it, and it gives no outcome.
  - The id of a journey is the `_id` that the file of its tree holds, and the id of a
    node is the `_id` of its file, never a part of the name of a folder or of a file:
    a folder that was renamed still pushes the journey under its own id. The id of a
    journey, of a node and of the type of a node is put into the path of a request, so
    a push refuses (a failed outcome for its folder, no request) an id that is not one
    name: `.` or `..`, an id that begins with `;`, holds `/`, `\`, `?`, `#`, `%`, `${`
    or a control character, or begins or ends with a blank. A pull judges the same ids
    with the same rule and does not write a file for one: it is a `refused` finding
    for the journey (the other journeys are written, and the folder of the realm is
    not owned by the pull), so that a file that a pull wrote can always be pushed. The
    commands wrote a file for such an id and sent it as it stood. Ids that a tenant has
    (`Progressive Profiling`, `a.b-c_d:e`) are not changed.
  - A name that a reader lists in a folder of a journey (the folder of the journey, a
    file or a folder of its `nodes/`, a file of the folder of the inner nodes of a page
    node) and that is not one name of a file (`.`, `..`, an empty name, a name with `/`
    or `\`, a control character) is the failed outcome of that folder, and the reader is
    never asked for it. A name that is not text, or is longer than 255 bytes, is refused
    with its path. A control character in the name is written as `\u0001` in the id of
    the outcome.
  - Two journeys whose folders are one (ids that differ only in case, on a file system
    that ignores case) are not both written by a pull: the first is written and the
    later one is a `collision` finding. In a push, two folders that hold one id, or ids
    that differ only in case, are not both written either: the first is written and
    the second is a failed outcome that names the path of the first. A node that is
    held twice in one journey is a failed outcome for the folder, and so is a file of
    a node that holds no `_id` or no type that is a text.
  - A journey that names an ESV placeholder (`&{esv.<name>}`), in its tree or in one
    of its nodes, for an ESV that the tenant does not hold is refused, as every other
    push of a file set refuses an object that does so (see the item about the ESV
    check above, and
    https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md
    ): its outcome has the error with the code `ESV_PLACEHOLDER_UNRESOLVED`, nothing
    of it is written, and the other journeys are written. The commands wrote it.
  - The inner nodes of a `CustomPageNode` are written to a folder, and read from it,
    as the inner nodes of a `PageNode` are; the commands wrote the inner nodes of a
    `PageNode` only. A node that the tree gives no display name is named by its id
    alone (`<node id>.json`), where the commands wrote `undefined - <node id>.json`.
    The name of a file is made as every other name of a file of the file sets: a
    character that a file name cannot hold is written as `%XX`, and a name that is too
    long is cut and ends with a checksum of the whole name, so that two long ids that
    begin alike have two folders. A push never reads the name of a folder or of a file
    as an id.
  - Every `${` of a value is written escaped by a pull and read as text by a push (as
    for every file set); `_rev` and the modified properties of the tree and of each
    node are kept in the files, as the commands kept them; a secret that a node holds
    is written as the tenant holds it.
  - The export and the import print what they print (a count of the journeys with
    validation findings, a progress indicator, the warnings of the validation)
    through the console of the library, as they do for every caller; `pullJourneys`
    and `pushJourneys` print nothing of their own.
  - The type is in the registry (`journeys` 130 for a pull and 280 for a push) and is
    left out of MCP for now. Not part of these two functions: the delete of journeys,
    enable and disable, and the guard that a replace-all or a delete of journeys
    needs.

- New in 5.x: `frodo.authn.journey.pullJourneys` and `pushJourneys`
  take a selection and a list of dependencies, and **what they pull and push by
  default is not what they did in 5.0.0-77**. The signatures are
  `pullJourneys(realm?, select?, dependencies?)` and
  `pushJourneys(reader, realm?, select?, dependencies?, validate?)`.
  - `select` is the selection of the other types of the file sets, exactly one of
    `{ id }`, `{ name }` (the name of a journey is its id) and `{ prefixes }`. A pull
    of one journey reads that journey with the requests for it, and not the list of
    the journeys of the realm; a push lists the folders of the journeys, reads the tree
    of each to learn which journey it holds, and reads the nodes of the journeys that
    it writes only. A pull with a selection owns no folder, so that a caller that
    cleans the folders that a file set owns removes nothing that was not named.
  - `dependencies` is a list of the keys of the types whose objects a journey needs
    and that are pulled and pushed with it: `journeys` (the journeys that the nodes of
    a journey call, an inner journey node and a back channel initialization node, to
    any depth; with a selection only, for without one every journey of the realm is
    pulled and pushed anyway) and `scripts` (the scripts that the nodes of the
    journeys name). **Left out, it is `['journeys', 'scripts']`.** A key that is none
    of these is refused, with the keys that are allowed in the message and nothing sent
    (a pull gives one `refused` finding, a push throws before it reads a file).
  - **A pull** now also writes the scripts that the nodes of the journeys name, in the
    files of a pull of the scripts (`realms/<realm folder>/scripts/scripts-config/<id>.json`
    and the text in `scripts-content/<context>/<name>.groovy` for a Groovy script and
    in `<name>.js` for every other script; up to 5.0.0-78 it was `<name>.js`, for the
    JavaScript scripts, the only ones that were written), where 5.0.0-77 wrote the
    journeys and nothing else. A scripted node counts when its script is an id and
    not `[Empty]`, and when the node uses its script by the rule that the validation
    of a journey has (a decision node that is scripted always does; a device match
    node does when its `useScript` is true). Each script is read once for each
    realm, by its id, whatever the number of the journeys that name it, and the files
    are those that `pullScriptsConfig` writes for the same scripts (the same bytes,
    the same `_rev` handling, the same text of the script); a script of any language
    is written (up to 5.0.0-78 a script that was not JavaScript was the finding of
    the scripts, and had no file). A folder of the scripts
    is never owned by the pull, for it holds scripts that no journey names. A journey
    or a script that is needed and cannot be read is one `unreadable` finding for it
    and the others are written.
  - **A push** now also reads the files of the scripts of the realm, as a push of the
    scripts reads them, and writes the scripts that the journeys it pushes name, with
    the journey (the import writes them before the nodes), where 5.0.0-77 wrote the
    journeys and nothing else. A journey that names a script that no usable file of
    the scripts of its realm holds is refused alone: its outcome has an error that
    names the script, and nothing is written for it. A push of journey files that an
    earlier pull wrote, with no files of scripts, therefore refuses every journey that
    has a scripted node; a journey with none is pushed as before. The ESVs that the
    text of a script names are checked with the journey that names it, which is
    refused alone when the tenant does not hold one. A script that is the same as the
    tenant's is not written again.
  - **To get the result of 5.0.0-77**, pass an empty list, `[]`: a pull then writes
    the journeys and no script, and a push writes the journeys and no script and
    reads no file of the scripts. `['journeys']` is the same for a call that has no
    selection (the journeys that are needed are already all of the journeys), and
    with a selection it adds the journeys that the selected ones need.
  - `validate` is a boolean that switches the validation of a push off: `false`
    writes the journeys without the validation that the import runs, so that a
    journey that does not validate is written as its files hold it and no outcome
    says anything of a validation; left out, `undefined` or `true`, the journeys are
    validated, as they are without the argument. It turns off nothing else: the
    check of the ESVs, the order of what the journeys need and the check of the ids
    stay. A value that is not `true` or `false` is refused with one sentence,
    before a folder is listed or a file is read.
  - Other things that a caller sees in the scripts and the journeys that a journey
    needs: a text that has no final newline gets one in its file, and a tab or a line
    end is kept as the text has it (the files of the pull of the scripts); a script
    of any language is written (up to 5.0.0-78 a script that was not JavaScript was
    not written, and was a `not-of-type` finding); a script
    that cannot be read is an `unreadable` finding that has its id; a journey that a
    node names and that the tenant does not have is an `unreadable` finding that has
    its id, and a back channel initialization node is followed to its journey as an
    inner journey node is.

- New in 5.x: `frodo.script.pullScriptsConfig` and `pushScriptsConfig` (the
  scripts of every realm, or of one realm; up to 5.0.0-78 only the JavaScript scripts).
  They carry the logic that
  the config-manager commands of frodo-cli had for scripts, with the same requests
  in the same order (a pull is the read of the list of realms and then one list of
  scripts for each realm, the one request of `readScripts`, and no read of a
  library configuration; a push is, for each script, a read of the script and one
  update request when it differs from the tenant's, or the update request alone
  when the state forces the update, and the same second request under the name
  `<name> - imported (1)` when the tenant answers 409) and the same files:
  `realms/<realm folder>/scripts/scripts-config/<id>.json`, with
  `{ "file": "scripts-content/<context>/<name>.js" }` as its `script`, and the
  text in `realms/<realm folder>/scripts/scripts-content/<context>/<name>.js`
  (`.groovy` instead of `.js` for a Groovy script, as the item on the scripts of every
  language below says; up to 5.0.0-78 it was `.js` for every script that was written),
  with the tabs, the line ends and every `${` of the text as the tenant has them,
  and a newline at the end when the text has none, as the commands wrote them (a
  text that ends with one newline or more is written as it is, and none is cut).
  A script whose text has no newline at its end is therefore written once more by
  the first push after a pull of it: the file has the newline, so the text that
  the push sends has it, and the text of the script in the tenant gets it. The next
  pull and push change nothing. The functions differ in these ways, so a command
  line that moves to them changes with them:
  - Every `${` in a JSON file that a pull writes is escaped (`\${`), so that a push
    reads it as text and fills only the names of the state that a person wrote
    there, where the commands wrote it as it was: a description that holds
    `${NAME}` is written as `\${NAME}`. The text files are written as they are,
    and a push reads them as they are, with no placeholder filled.
  - A pull and a push can be narrowed to one script, or to some, with the new
    last argument `select` of `pullScriptsConfig` and `pushScriptsConfig` (on the
    facade and as the functions of the module), a value of the new type
    `ObjectSelector` (exported from the package root) that holds exactly one of
    `{ id }` (the script with that id), `{ name }` (the script with that name)
    and `{ prefixes }` (the scripts whose name starts with one of the texts of a
    list). Without it nothing changes: a pull pulls and a push pushes every
    script. A pull of one script by its name was the request
    `scripts?_queryFilter=name eq "<name>"`; it is now the one list request that
    the pull of every script sends, and the recordings of a caller that pulls one
    script by its name have to be made again. The pull splits the whole list, so
    that the file names and the collisions are those of the pull of every script,
    and keeps the files and the findings of the selected scripts, with the `name`
    that a finding now has (a new, optional member of `PullFinding`); a realm that
    was read and holds no script with the id or the name is an `unreadable`
    finding, and a selection by prefix that matches nothing gives none. The push
    reads and fills every file of the folder as it does for every script, and
    matches the script that a file holds, as the file holds it after the
    placeholders are filled: only a selected script is read for its text, checked
    for the ESVs that its text names and written, and the files of the other
    scripts have no outcome. A file that cannot be used is the error of its
    outcome, unless a selected script was found in another file of its realm: its
    outcome is then `skipped`. A realm that has no file for an id or a name that
    was selected, and no file that failed, has one outcome whose error says so
    and whose id is the realm folder. A selection that is not exactly one of the
    three, holds an empty text, an empty list or a list with a hole, has any other
    member, or holds a member that is not a plain value of the object itself (a
    getter, one that is not enumerable) is one `refused` finding of a pull, which
    sends nothing, and the error of a push, which lists and reads nothing; a
    getter or a `Proxy` that throws when it is read is refused in the same way.
    A member that only the prototype of the selection holds is not read: it is
    ignored when the selection holds one member itself, and a selection that
    holds none itself is refused as one that holds none. An id that the answer
    of the tenant holds twice stands for the script that comes first, the one
    whose files are written: a selection that names only a later script with
    that id gives no file.
  - A script of any language has its files (up to 5.0.0-78 a script that was not a
    JavaScript script was a `not-of-type` finding of its own and had no file, where
    the commands left it out without a word). A script that
    cannot be written is a `refused` finding and no file is written for it: a text
    that is not a text, a name or a context that is not a name that a file can have
    (empty, `..`, a device name), an `_id` that is absent, not one name or has `${`
    in it. Two scripts whose files are one file on a file system that ignores case
    or Unicode form are a `collision` finding for the later one (the id that sorts
    first keeps its files), with no file at all for it, not even its JSON. A pull
    owns the folders `scripts-config` and `scripts-content` of every realm that it
    read, also when the realm has no script, and no folder of a realm that could
    not be read (a finding that names the realm, and the others are pulled). The
    root realm of a Cloud deployment is never read: a pull of it alone is one
    `notice` finding and no request, and a push leaves its folder alone.
  - A push takes the id of a script from the `_id` that its file holds, never from
    the name of the file, and refuses with no request a file whose `_id` is absent,
    is not one name or holds `${`, and a file with no name that is a text and not
    blank (the commands refused that file too). Of two files with one `_id`, or
    with ids that differ only in case, the later one fails with an error that names
    the path of the earlier. A reference that a placeholder made, or that leaves the
    folder `realms/<realm folder>/scripts`, is refused, and the error holds neither
    the reference nor the id. The scripts are written realm by realm in the order of
    the ids, where the commands wrote them in the order that the file system listed
    them.
  - A push encodes the text of a file itself before it asks `updateScript` to
    write it. `updateScript` sent a text that happens to be valid base64 (`abcd`)
    as it was, taking it for an encoded one; the text of a file is always text, so
    it is encoded.
  - A script whose text names an ESV is checked as the item on the pushes of a file
    set above says, and only its text: a text that names an ESV placeholder
    (`&{esv.<name>}` with no default) for an ESV that the tenant does not hold is
    the error of the outcome of that script, with the code
    `ESV_PLACEHOLDER_UNRESOLVED` (`ESV_PLACEHOLDER_UNVERIFIED` when the ESVs cannot
    be read), and no request writes it, and the other scripts are written. The text
    is checked by `updateScript`, once, and only for a script that differs from the
    tenant's (or every script when the update is forced). No other member is
    checked, as the commands did not look at them: a script whose description names
    a missing ESV is written, with the description as it stands in the file. The
    switch `allowUnresolvedEsvPlaceholders` of the state allows a text that names
    such an ESV.
  - The type is in the registry (`scripts` 230 for a pull and 250 for a push, on
    every deployment) and is left out of MCP for now. The folders that it owns are
    also written today by the config-manager pulls of the journeys and of the
    applications, which have to leave the scripts to the owner when they move to
    the library.
  - For the command that moves to these functions: a push of a realm that has no
    script folder in the file set, of a realm that the file set does not hold, or
    of a root with no `realms` folder gives no outcome and no error, where the
    commands failed with exit code 1 in these three cases and made no request, so
    the command has to keep that exit code itself.

- New in 5.x (after 5.0.0-78): the file sets of the scripts write and read the scripts
  of every language, the text of a Groovy script in a `.groovy` file. This covers
  `pullScriptsConfig` and `pushScriptsConfig`, and the scripts that `pullJourneys` and
  `pushJourneys` carry with the journeys. Up to 5.0.0-78 only a JavaScript script had
  files, and a script of another language was a `not-of-type` finding with no file.
  Now a script whose language is exactly `GROOVY` has its text in
  `scripts-content/<context>/<name>.groovy`, and every other script (JavaScript, a
  script with no language, a language that the tenant does not know) in
  `scripts-content/<context>/<name>.js`; the JSON file keeps the language as the
  tenant has it. A script whose language is a value of the script itself that is not
  a text (a number, a list or an object; a tenant never answers one) is not written
  and is a `not-of-type` finding, as every script that was not JavaScript was up to
  5.0.0-78. The ending is a name and nothing more: a push takes the language
  from the JSON file and the text from the file that its `script` refers to,
  whatever the ending of that file is, and never turns an ending into a language, so
  a tree that holds a Groovy text in a `.js` file (an earlier pull, or another tool)
  still pushes. What a caller sees:
  - **The first pull over a folder that an earlier pull wrote** writes, for each
    Groovy script, the JSON file with its reference changed to `<name>.groovy` (a
    difference in a version control system) and the new text file. The old
    `<name>.js` of a Groovy script is not touched by a pull: nothing reads it (a push
    follows the reference), and a caller that cleans the folders that a file set owns
    removes it. A person who edited that old file has to edit the new one. The files
    of the JavaScript scripts are the bytes that they were.
  - **A script whose language changes at the tenant** gets, at the next pull, a JSON
    file that refers to the text file of its new ending and that file; the text file
    of the other ending stays, unreferenced, as the old text file of a script that
    was renamed does.
  - **Trees of other tools** that write `.js` for a Groovy text flip the ending when
    the two tools take turns on one folder.
  - **The default Groovy scripts** of a ForgeOps or a Classic deployment are written
    too, as the default JavaScript scripts are: a pull writes more files, and a push
    reads those scripts once more and writes none that is unchanged.
  - **The name of the text file is budgeted for its ending**: a name that does not fit
    in a file name is cut and ends with a checksum of the whole name, and `.groovy`
    takes seven bytes where `.js` takes three, so a Groovy script is cut from a name
    of 249 bytes where a JavaScript script keeps its name up to 252 bytes. A
    JavaScript script keeps exactly the file name that it had.
  - **A journey that names a Groovy script** is pulled with the files of that script
    and can be pushed from them; up to 5.0.0-78 it was refused by a push, for no
    file held the script.
  The rule is the library's proposed record
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/0028-a-script-of-any-language-is-a-file-of-the-scripts-file-set-and-a-groovy-text-ends-in-groovy.md
  (a script of any language is a file of the scripts file set, and the text of a Groovy
  script ends in .groovy).

- <a name="placeholder-values-as-is"></a>**A value that fills a placeholder is put in as it is, and a placeholder that is
  also written escaped is read right.** `frodo.utils.readJsonFile`, the pushes of
  the types that read files, `frodo.utils.unSubstituteEnvParams` and the import of
  IDM config objects (`frodo.idm.config.importConfigEntities`) took the value for
  a replacement pattern of `String.prototype.replaceAll`, so the characters `$$`,
  `$&`, `` $` ``, `$'` and `$1` in a value changed it: a password `pa$$word` was
  read, and imported, as `pa$word`, and `$&` gave back the placeholder. They now put
  the value in as it is (how a value inside a JSON string is read is in the next
  entries). In the functions that read files (`readJsonFile` and the
  pushes), a value that holds `${B}` is no longer read again as the placeholder `B`,
  and a value that holds `\\${` is no longer unescaped. A value that ends in two
  backslashes was also joined with what follows it: when the text went on with a `${`
  that is no placeholder (one that is never closed on its line), the two backslashes
  and that `${` were read as the escaped `${`, and the backslashes were dropped; the
  value now keeps its backslashes. A file that holds `${A}` and the escaped `\\${A}`
  filled both with the value (the escaped one with its two backslashes in front of
  it) and now reads the first as the value and the second as the text `${A}`. Not
  changed: `unSubstituteEnvParams` and the import of IDM config
  objects replace the names one after the other, so a value that holds `${B}` is
  still read again when the name `B` comes later.
- <a name="values-inside-strings"></a>**Breaking change: a push of a file set fills a value inside a string by the
  rule of the imports.** A placeholder `${NAME}` that stands inside a JSON string
  of a file is now filled with the value as the content of that string, by every
  `push…Config` function of the facade, so a value can no longer add a member to
  the file or change its shape. A value that is the content of a JSON string
  (escaped by hand, as an env file holds it: `ab\"cd`, `line1\nline2`,
  `^\\d+$`, a key set with its quotes escaped) is read as escaped, as the old
  insertion read it. Every other value is taken as it is (`ab"cd`, a line break,
  `C:\zion`). Up to 5.0.0-83 every value was put into the text as it is, so such
  a value failed the file with `not valid JSON`, was pushed changed with no
  error, or added a member. The commands of the command line that push file sets
  behave this way from its next release
  ([the issue](https://github.com/rockcarver/frodo-lib/issues/1408)).
  - **What to look at:** a value that holds a backslash is read as escaped when
    all of it can be read that way, so `C:\temp` is `C:`, a tab and `emp`. Where
    a backslash is to stay one, write it twice (`C:\\temp`).
  - **Coming from 5.0.0-84 to 5.0.0-96:** those releases took every value of a
    push literally, also the text that `${BASE64:NAME}` decodes to, apart from a
    key set that was escaped by hand. A value that holds an escape and is to
    arrive with its backslash needs the backslash written twice now.
  - A value for a secret or a variable that a pull wrote as a placeholder can
    always be given as JSON writes it (`ab\"cd`, `line1\nline2`,
    `C:\\temp`), so that a pull and a push give the tenant what it held. It can
    also be given as it is when it does not read as escaped.
  - Only the JSON of the file itself is protected. JSON text or a script that a
    string of the file holds is the content of that string, so a value can still
    change that inner text, for example the `X` of
    `"note": "{\"a\": \"${X}\"}"` or of a script that holds `"${X}"`.
  - A script or text file that lies beside the JSON of a file set is no JSON: a
    value is put into it as it is written, escaped or not.
  - A placeholder that stands for a whole value, written without quotes
    (`"count": ${COUNT}`), has rules of its own: see the next entry.
  - New: `frodo.utils.fillFileSetPlaceholders` fills the text of a file as these
    pushes fill it, and pushes nothing. A consumer that reads a file itself, to
    decide what a push of a file set will write or delete, uses it: a copy of the
    old fill can read another file than the push reads. Its option `keySets`,
    which 5.0.0-84 to 5.0.0-96 needed for a key set that was escaped by hand,
    changes nothing any more.
- <a name="unquoted-placeholders"></a>**Breaking change: every push of a file set takes a placeholder without quotes,
  as one JSON value.** A placeholder can stand without quotes for a whole value
  (`"count": ${COUNT}`, `"enabled": ${FLAG}`, `"list": ${LIST}`) in a file of
  every type that is pushed from a file set, as the commands took it. Before,
  most types refused such a file as not JSON until its placeholders are filled,
  and the others put the value into the text as it was. The `push…Config`
  functions, `pushJourneys` and their `merge…` functions now have the rules that
  `pushVariablesConfig` has (below), and the file that breaks one is an error of
  its own, for which nothing is sent. The message names the file, never a name or
  a value:
  - a value without quotes has to be one JSON value and stand where a value
    stands: a text needs its quotes (`"a text"`), and a value such as
    `1, "other": 2`, which added a member, is refused;
  - a member name cannot hold a placeholder, in quotes or not (an escaped `\${`,
    as a pull writes it, is not one);
  - once filled, no object of a file may write a member name twice, also when no
    placeholder wrote it (a parser kept the last one without a word).
  - **A placeholder can make an id, in every type**, in quotes or without
    (`"_id": "provisioner.openicf/${NAME}"`), as the commands took it. Before,
    agents, AI agents, software publishers, CIMD profiles, trusted JWT issuers,
    authorization policies, connector definitions, IGA workflows, internal roles,
    locales, organization privileges, remote proxies, circles of trust, scripts,
    secret mappings, service objects and telemetry refused it. The filled id is
    checked by the rule that checks an id that is written out: one that is not
    one name of a request path (or what its type asks for), or that holds `${`
    once filled, fails its file and nothing is written for it, and of two files
    that fill to one id the first is written and the later one fails. A name that
    has to match the folder of its file (a policy set, the `applicationName` of a
    policy) is matched once filled. A push still reads its files by the names
    that they have: a filled value names no file. A reference to a file is never
    made by a placeholder. A pull writes the files that it wrote.
  - These are the rules of the read of a file. What was read is not filled
    again (see the next entry).
  - **What to change:** a value for a placeholder without quotes that is a text
    needs its quotes (or put the placeholder inside quotes in the file), and a
    member name that a file writes twice has to be written once.
- <a name="idm-placeholders-filled-once"></a>**Breaking change: a push of an IDM config entity fills a placeholder once,
  where a file is read.** The push of access, audit, connector servers, email
  provider, endpoints, KBA, locales, managed objects, organization privileges,
  password policy, schedules, terms and conditions, UI and the IDM filter of the
  CORS configuration filled what it had read a second time when it imported it
  ([the issue](https://github.com/rockcarver/frodo-lib/issues/1439)). It does not
  any more:
  - an escaped `\${NAME}` of a JSON file, as a pull writes it, and a value that
    itself holds `${...}` are sent as that text, in a value and in the name of a
    member;
  - a script or text file (of endpoints, schedules, managed objects and terms and
    conditions) is filled where it is read, once, for the names that the state
    holds, never with the variables of the process. Every other `${...}`, such as
    one of a template literal of a script, stays. A value is put in as it is and
    is not read again. A `\${NAME}` stays as it is written, with its backslash
    (it was filled before). The `mergeEndpointsConfig`, `mergeSchedulesConfig`,
    `mergeManagedObjectsConfig` and `mergeTermsAndConditionsConfig` functions
    give these texts filled;
  - these texts are filled before the check of the ESVs that they name, so a name
    that a placeholder builds (`&{esv.${PART}}`) is checked like any other: the
    object is refused with `ESV_PLACEHOLDER_UNRESOLVED`, and nothing of it is
    sent, when the tenant does not hold the ESV (before, it was sent unchecked).
    The message never holds the built name
    ([the record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md));
  - a pull writes these script and text files as they are, so, as before, a
    `${NAME}` in one of them is filled by a push whose state holds `NAME`: write
    `\${NAME}` where it has to stay;
  - a push that merges one type of managed object writes the other types back as
    the tenant holds them: a literal `${NAME}` in one stays, and a value of the
    state that equals a `true` or a number of the configuration no longer fails
    the push ([the issue](https://github.com/rockcarver/frodo-lib/issues/1440)).
  - **What to change:** an escaped `\${NAME}` in a JSON file that was meant to be
    filled is written `${NAME}`. Do not hand what one of these `merge…` functions
    gives to `importConfigEntities` or `importSubConfigEntity`: they fill what
    they are given.
  - Not changed: `frodo.idm.config.importConfigEntities` and
    `importSubConfigEntity` still fill the `${KEY}` of what a caller hands them.
    The commands of the command line that read a file themselves and rely on
    that fill (`idm import`, `idm schema object import`, `config import` and
    `config-manager push config-metadata`) work as before.
- <a name="invalid-json-errors"></a>**The error of a text that is not JSON after its placeholders are filled holds no
  part of the text.** The parser of JSON puts a window of the text into its message,
  and the text holds the values that the placeholders were filled with, so a secret
  of the state could reach the message, the causes and the stack of the error.
  `frodo.utils.readJsonFile` still throws `Error parsing JSON from <file>`, but its
  cause is no longer the `SyntaxError` of the parser: it is a `FrodoError` that says
  `The text is not valid JSON`, followed by `at position N, counted in the text after
  its placeholders are filled` when the parser gives a position. As measured on
  Node.js 26.5, the parser gives a position for a `:` that is missing after a
  property name, a `,` or `}` that is missing after a value (also when the text ends
  there, `{"a":1`), a property name that is not a double-quoted string, a string
  that is not closed, a bad escape and text after the value. It gives none for
  `Unexpected token` (a word or a character where a value must start, such as
  `{"a": abc}` or `[1,]`) and for `Unexpected end of JSON input` (a text that ends
  where a value must start, such as `{"a":`, or an empty text): then the cause says
  only that the text is not JSON, and the file name is what tells where to look. With `resolvePlaceholders`
  false nothing is filled, and the cause is still the `SyntaxError` of the parser
  with its window. The import of an IDM config object that is not JSON after the fill
  (`frodo.idm.config.importConfigEntities`) now fails with `The config object is not
  JSON once its placeholders are filled` and the same cause, and the import of a
  journey (`frodo.authn.journey.importJourney`) whose script is a text that is not
  JSON fails with `Error importing <realm> realm script <name> (<id>) in journey
  <id>` and the same cause. A journey import with `reUuid` writes the new ids into
  the text of a page node and of the tree and parses it again: when an id is itself
  JSON text and makes the text invalid, the import fails with `Error replacing the
  ids of the inner nodes of <realm> realm node <id> in journey <id>` or `Error
  replacing the ids of <realm> realm journey <id>` and the same cause. In all
  four the cause was the `SyntaxError` of the parser. Code that reads the class or
  the message of that cause must read the new one.
- <a name="object-member-placeholders"></a>**A placeholder that is named like a member of every object has no value unless
  one is set.** `${toString}`, `${valueOf}`, `${hasOwnProperty}`, `${constructor}`
  and the other names that every object has found that member in the values of the
  state. As measured on the version before this change, with no value set,
  `${toString}` read `[object Undefined]`, `${constructor}` read the text of the
  placeholder itself, `${isPrototypeOf}` read `false`, `${__proto__}` read `[object
  Object]`, and the other eight (`hasOwnProperty`, `valueOf`, `propertyIsEnumerable`,
  `toLocaleString`, `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`,
  `__lookupSetter__`) threw a `TypeError`. They now fail like any name that has no
  value, with `No value found for placeholder "toString"`, and
  `state.getEnv('toString')` gives `undefined`. A value that is set under such a name
  (`state.setEnv`, `state.setEnvs`) is read as for any other name; `__proto__`
  cannot be set and stays without a value.
- <a name="file-name-collisions"></a>**Two ids or names that a case-insensitive file system takes for one file are
  reported as a collision in more cases.** The pulls of the types to a file set
  compare the file names that two objects would get as such a file system does:
  `A.json` and `a.json` were always one name. The comparison now folds case in full,
  as the Unicode case folding does, so letters such as `ß` and `ss`, `ﬁ` and `fi`,
  `ς` and `σ`, `ſ` and `s` count as one name as well, and the dotless `ı` stays apart
  from `i` and `I`. Of two ids that now collide, the later one is reported as a
  collision and no file is written for it; before, both were written, and on a
  case-insensitive disk one file replaced the other. No file name changes, and two
  names that collided before still collide. This was tried on APFS only; the library
  does not look at the file system it writes to.
- <a name="schema-property-writes"></a>**A schema property is written as it is, and only what a change names
  changes.** `frodo.idm.managed.schema.updateManagedObjectSchemaFlatProperty`
  rebuilt the whole property from the fields that the library models. An update
  of one field therefore also dropped the keys that the library does not model
  (`usageDescription`, `isPersonal`, `policies`, `pattern`, `scope`, the
  `properties` and `order` of an object property) and wrote the defaults of the
  builder (`returnByDefault: false`, `userEditable: false`, `globals: {}`) into
  keys that had none. It now applies the change to the property as it stands, and
  `propertyData` is that whole property. A change that would remove keys the
  library does not model (an array property turned into a single value over keys
  of `items` that the library does not model, a script cleared over keys of its
  object that the library does not model) is refused with a `FrodoError`, and
  nothing is written. `frodo.idm.managed.schema.mergeManagedObjectSchemaPropertyFields`
  is the new pure function that returns that property without writing it. A
  caller that wants a property replaced as a whole writes the definition itself
  (`setSchemaProperty` places it and keeps the order in step).
  `frodo.idm.managed.schema.updateManagedObjectSchemaRelationshipProperty` did the
  same with a relationship: one changed field dropped the keys the library does
  not model (`policies`, `usageDescription`, `isPersonal`, `notifyRelationships`,
  `relationshipGrantTemporalConstraintsEnforced`, the `_grantType` of the
  reference properties, the `conditionalAssociationField` of a resource
  collection entry), kept only the first entry of the resource collection,
  replaced the id that the server assigned by the property name, and wrote
  `managed/undefined` as the path of a relationship whose target is not a managed
  type (`internal/role`). It now applies the change to the definition as it
  stands. The descriptor of the reverse side is still put into every write of a
  bidirectional property, and a change of the to-many setting moves the core of
  the property between the node and `items` with all its keys (a property that
  becomes to-many gets the `id` and the `title` of `items` that the builder
  writes).
  `frodo.idm.managed.schema.mergeManagedObjectSchemaRelationshipPropertyFields` is
  the new pure function that returns the forward definition and, with
  `withReverse`, the reverse definition that the update would put.
  The list of required names of the type changed with it. `setSchemaProperty` now
  changes the list only for a property definition with a boolean `required`:
  `true` adds the name (and creates the list if the type has none), `false`
  removes it. It used to remove the name from the list whenever the definition had
  no `required` (and every property definition that a Cloud tenant holds has none,
  so an import of an unchanged export took a required property out of the list),
  to add the name when `required` was an array (an object property carries the
  list of its own sub-properties there), and to write `required: []` into a type
  or object property that had no list. A script that relied on an import of a
  property definition without `required` to remove the name from the list needs
  `required: false` in the definition now. `updateManagedObjectSchemaFlatProperty`
  changes the list only when `changedFields` has a boolean `required`. It also no
  longer appends the property name to the `order` of the type when `order` does not
  list it (it did, through `setSchemaProperty`); the property keeps its place in
  `properties` and its place, or its absence, in `order`.
- **A check of a security layer holds its `mitigation` as a list.** The
  security scan (`frodo.security`, experimental) reads the `mitigation` of a
  check as a list of one to five entries, each with its own `level`, and no
  longer loads a check whose `mitigation` is a single object, as every check
  was before levels. A scan leaves such a check out and says
  `invalid definition: acme.check: mitigation must be a list`, and
  `frodo.security.checks.validate` reports that one problem and nothing else of
  the check. To migrate a layer, put the object in a list and give it
  `"level": 1`. The bundled checks are lists already, with one entry each, and
  the catalogue version that made them lists is `2026-12-18`.
- **Three journey checks offer levels.** A finding of
  `journey.session-not-gated`, `journey.gate-outcome-reaches-success` or
  `journey.session-not-gated-no-subject` of the security scan
  (`frodo.security`, experimental) listed one manual plan at level 1. It now
  lists up to three assisted plans: level 1 (inner tree only), level 2 (no
  session) and level 3, the hard stop (disable). In 5.0.0 a finding of the first
  two checks on a journey that no journey calls had no level 1. From 5.0.1 it
  has one, so a call that asks for level 1, the default, is no longer answered
  `refused` for such a journey: once approved and applied, the journey can no
  longer be started by its name, and since no journey calls it, it cannot be
  started at all.
- **A journey can be made inner tree only, or disabled.** `apply` of
  `frodo.security.mitigate` (experimental) now writes level 1 and the hard stop
  of the three journey checks on a Cloud tenant, and from 5.0.1 level 2 (no
  session) too; 5.0.0 refuses level 2 with "This level has not been shown to
  work yet". `revert` puts each of them back, so a revert of a hard stop turns
  the journey on again.
- **`revert` of `frodo.security.mitigate` (experimental) puts back only what a
  mitigation could have journaled.** It refuses, with no request for it, an
  entry whose changes are not the writes of one level of the mitigation of its
  check, or whose finding id is not the id of a finding about what its subject
  names, in its realm. Before, that test of the id was made for journeys only,
  so an entry about a setting of a realm was reverted whatever its id and
  subject said. A journal that frodo wrote is put back as before.
- **A link that an Email Suspend node mails can count as a gate, and a new check
  reports the links that cannot be shown bound.** The journey checks of the
  security scan (`frodo.security`, experimental) took an Email Suspend node with
  the object lookup off for no gate at all. It is now a gate when its link is
  bound to the account by value: it goes to the address by which Identify
  Existing User found the account, and nothing on the way can change that
  address or choose another account. No check of a journey without a gate then
  reports that journey for this link: `journey.session-not-gated`,
  `journey.session-not-gated-no-subject`, `journey.open-registration-session` (a
  registration whose address the link verifies and that asks for no user name),
  `journey.session-bound-ungated` and `journey.inner-journey-directly-callable`
  stop reporting it, and the journey that calls it. Where the binding cannot be
  shown, the journey is reported by the new check `journey.email-link-not-bound`
  (risk review, verdict `EMAIL_LINK_NOT_BOUND`) instead. A journey on which the
  requester chooses the account or the address (a user name is asked for, the
  address is asked for again after a lookup found an account, or the account is
  found by another value that was typed) keeps the finding that it had, also
  when an account is made afterwards: a registration that asks for a user name
  between the link and the creation stays an open registration. A finding that
  stays keeps its path and verdict, and so its fingerprint, where that path is
  still open; where the link closes it, the finding shows another path and a
  baseline reports it as `reopened`. The new check has ids of its own, so a
  baseline that accepted one of the old findings does not cover it, and a run
  that fails from high risk can now pass for such a journey. In a realm with an
  Email Suspend node the journeys source reads the lookups and the attribute
  collectors in a last pass, within the same limit of one by one reads. The
  catalogue version is `2026-12-22`.
  Other findings of journeys with such a link change too, downwards and upwards:
  - a `review` or `info` finding for a node that cannot be judged, on a path
    after a bound link that a found account stands behind, is gone: the link is
    the gate there. After a link whose lookup found no account it stays, unless
    an account is made after that node;
  - a journey whose worst path was past the link now shows its next worst one,
    for example a gate that cannot be verified, an open registration or a gate
    condition instead of a `critical` finding;
  - a failed outcome of a gate that only leads into a journey that is gated by a
    link is no longer `journey.gate-outcome-reaches-success`;
  - the failed outcome of an inner journey that is gated by a link is now the
    wrong wire of a gate, as for a gated inner journey, when the journey can
    fail, no bound link is passed after it and no inner journey run later on the
    way is judged as without these rules, so that a journey that wires it to
    Success can rise to `journey.gate-outcome-reaches-success` (`critical`).

- **A comparison with a security baseline lists `gone` instead of `resolved`,
  and reopens a journey finding for a new way only.** This changes the security
  scan (`frodo.security`, experimental) and
  `frodo.security.baseline.compare`. What a caller of the library changes:
  - the result of a comparison has no `resolved` list any more. It has `gone`,
    the records that no finding is about, each with `gone.outcome`: `resolved`,
    `withdrawn` (everything that the check read is as it was, so a newer
    library or catalogue, or a changed policy, no longer reports it) or
    `superseded` (another journey check reports the journey now);
  - `SecurityComparisonStatus` has `withdrawn` and `superseded`, and
    `summary` and `summary.byStatus` count them;
  - a scan report has `gone` and `multipleWays`;
  - `prune` (`pruneBaseline`) removes the resolved and the superseded records
    and keeps the withdrawn ones.

  What a user of a baseline sees: the records gain `ways` and `read`; a journey
  whose record holds its ways is reopened by a new way to Success that no gate
  stops, also inside an inner journey, and no longer by a rename of a step; a
  higher risk reopens a finding of any check; an edit of a script, of a node or
  of an inner journey that leaves the ways as they are keeps the acceptance and
  is listed in `changed` until the finding is accepted again. The first run
  writes `ways` and `read` as they are then, so what is open at that moment is
  accepted with each record: `multipleWays` lists the acknowledged journey
  findings that have more than one way, to read once. A record whose finding
  was gone before that run is `resolved`. A caller that runs
  `baseline.compare` itself, without the `subjects` of the run, gets no
  comparison of ways and no verdict on a record that holds `read`.

- **A security scan runs under a profile, reads the Identity Management access
  rules and the certificates of the environment, and checks its policy
  strictly.** This changes the security scan
  (`frodo.security`, experimental). What a caller of the library changes:
  - a new bundled check, `idm.access-policy-wildcard` (critical), reads the
    access rules of Identity Management, so a scan that covers `idm` (the
    default) now makes that request; a credential without the scope of Identity
    Management leaves the scan incomplete, and `components: ['am']` leaves the
    component out. Its finding belongs to no realm, so a scan of several realms
    reports it in each unless only one of them covers `idm`;
  - on a Cloud deployment two new checks read the certificates of the
    environment, which needs the scope `fr:idc:certificate:read`. A service
    account has it by default; a browser or device login does not ask for it,
    so such a scan is incomplete unless `components` leaves `cloud` out. Their
    findings belong to no realm;
  - the namespaces of the bundled check ids are reserved, and now include
    `idm`, `env`, `saml` and `secrets`: a customer layer whose `namespace` is one
    of them is refused as a whole, so its checks stop running; the scan lists it in
    `catalogue.problems` and fails for it only with `strictCatalogue`. Rename
    the namespace of the layer and the ids of its checks;
  - `components` has a third word, `cloud`, and a report and a baseline that
    name no selection list it;
  - eight new checks of the component `am` read more of each realm that a scan
    covers: the keys that the OAuth 2.0 provider publishes (one request,
    without a credential), the SAML providers (the list, and two requests for
    each hosted entity) and the secret mappings. A source that cannot be read
    leaves the scan incomplete, a published key endpoint that answers an error
    included. A lookup of an id of the family `KEY` now also lists the realms
    and reads the keys and the mappings of each;
  - the families `FED` (federation) and `KEY` hold these checks, and a report
    may hold `coverage.secretLabelsUnknown`;
  - on a Cloud deployment the check `secrets.mapping-secret-missing` (high)
    reports a secret mapping of a realm that names an ESV secret which does not
    exist. It also reads the list of the ESV secrets (metadata, no value) once
    for each realm, with the scope `fr:idc:esv:read`. A service account has the
    scope by default, and so does a browser login on the built-in client with
    its default scopes. A session without it leaves such a scan incomplete: a
    login whose client refused the default scopes and asked again for fewer (its
    access profile reports `DEFAULT_SCOPES_REDUCED`), a login with a client of
    your own (`loginClientId`), which asks for `fr:am:* fr:idm:*` only, or a
    login with a scope of your own that leaves it out. Log in again with the
    scope, or leave the check out with a profile that excludes it
    (`select.exclude`);
  - a report has `evaluatedOn`, `preview`, `profile` and `upcoming`, and
    `catalogue.policyChanged`; `nextBaseline` is absent when `asOf` previews a
    day. A finding of a dated check has `schedule`, its record `next`, a
    reopened one `dated`;
  - the policy refuses a key that its defaults do not have, in a section of the
    library and at the top unless it is the namespace of a layer of the call;
    a layer whose `schema` is not `1` is a problem and is not loaded;
  - `baseline.accept` refuses a record whose `next` day has passed: compare the
    baseline with a scan first.

  The catalogue version is `2026-12-26`. A baseline made before stays usable:
  its findings are matched as before, and the first scan writes the profile and
  the new policy digest. What the new checks find is new to it: the access
  rules finding is critical, so a scan that fails from high risk fails until the
  baseline holds it or the rule is narrowed.

- **A mitigation is `assisted` or `manual`.** This changes the security scan
  (`frodo.security`, experimental), and no old name is kept as an alias. The
  strategy `guarded` is now `assisted`, in the check files, the types
  (`SecurityMitigationStrategy`) and the results, and the strategy `automatic`
  is removed. A check of your own with an old word is not loaded, and the
  reason names the new one: write `assisted` for both.

  There is no opt-in for the mitigations of your own checks any more. The
  option `allowCustomAutomatic` of a call and the member `allowAutomatic` of a
  layer are ignored, whatever their value, and `degraded.customAutomaticDisabled`
  is gone. An assisted mitigation of your own check is planned as that of a
  bundled check is, with a warning; the library still writes nothing for such a
  check. A TypeScript caller that names the removed option or member gets a type
  error: take it out.

  The catalogue version is `2026-12-29`.

- **The members of a security layer that say what a check is are texts.** The
  id and the family of a check, the type and the id of its subject, the
  namespace of a layer and the entries of `disable` were taken by their text,
  so that `"id": ["acme.x"]` passed as `acme.x`. A value that is not a text is
  refused now: the check, or for a namespace the layer, is not loaded, and
  `checks.validate` says which member it is. Write each as a text.

- <a name="mcp-capabilities"></a>**The MCP catalog entries are called capabilities, not skills.** What the
  MCP surface of the library called a skill is an entry of the capability
  catalog, and it is now called a capability in every tool name, argument,
  result field, message and type. A skill is only an agent skill, a folder with
  a SKILL.md. The words are fixed by
  [a capability is an entry of the library's catalog, a tool is an MCP tool,
  and a skill is a folder with a SKILL.md](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md).
  It is a clean break: the old names are not kept as aliases, no message points
  from an old name to a new one, and nothing else changes. The capabilities,
  their ids, policies, trust tiers and risk classes are the same. The old names
  shipped in the stable releases of this library from 4.2.0 on, so a client
  that was written against them needs the changes below.

  | What | Before | Now |
  | --- | --- | --- |
  | tool that searches the catalog | `frodo_find_skills` | `frodo_find_capabilities` |
  | tool that describes one entry | `frodo_describe_skill` | `frodo_describe_capability` |
  | argument of the describe tool and of both dispatch tools | `skillId` | `capabilityId` |
  | argument of the find tool that filters by id | `skillIdPrefix` | `capabilityIdPrefix` |
  | array in the result of the find tool | `skills` | `capabilities` |
  | id of one entry of that array | `skills[].skillId` | `capabilities[].capabilityId` |
  | argument of the recommended dispatch of a find | `recommendedDispatch.arguments.skillId` | `recommendedDispatch.arguments.capabilityId` |
  | count in the data of `frodo_discover` | `skillCount` | `capabilityCount` |
  | tool names in `nextSteps` and in the guidance of `frodo_discover` | the old tool names | the new tool names |
  | `McpToolRuntimeTraceCandidate` and `McpToolRuntimeTraceCriteria` (types on the package root) | `skillId`, `skillIdPrefix` | `capabilityId`, `capabilityIdPrefix` |
  | `McpCanonicalTool['toolName']` and `McpToolExecutionRequest['arguments']` (types on the package root) | the old tool names and argument types | the new ones |
  | argument types of `@rockcarver/frodo-lib/types/mcp/ToolRuntime` (deep import) | `McpFindSkillsArguments`, `McpDescribeSkillArguments`, `McpDispatchExecutionArguments.skillId` | `McpFindCapabilitiesArguments`, `McpDescribeCapabilityArguments`, `McpDispatchExecutionArguments.capabilityId` |
  | field of `McpCapabilityDescriptor`, and so of the descriptor that `frodo_describe_capability` returns | `toolName` (always `frodo.` plus the `id`) | removed: the `id` says the same |

  What a client that still uses the old names sees: the two old tool names are
  unknown tools (`MCP runtime error: unknown tool '...'.`); the describe tool
  and both dispatch tools refuse a call that has only a `skillId` (the describe
  tool says it requires `capabilityId`, the dispatch tools say they require
  `capabilityId` or the selector tuple `{ operationType, domain, objectType }`),
  and a `skillId` next to a selector tuple is not read; a call of the find tool
  with `skillIdPrefix` is not refused, but the library ignores the key, so the
  answer is not filtered by the prefix. No message names the old names or the
  new ones as a way back.

  What to change: the configuration of every MCP client and every saved
  permission rule that names `mcp__<server>__frodo_find_skills` or
  `mcp__<server>__frodo_describe_skill` (use the new tool names); saved prompts
  and instructions that tell an agent to call the old tools; your own calls
  that pass `skillId` or `skillIdPrefix`, and your own readers of the find
  result (`skills`, `skills[].skillId`) and of the data of `frodo_discover`
  (`skillCount`); your own readers of a trace event of the find tool; the three
  deep-import type names; and any reader of the `toolName` of a descriptor.

- <a name="ids-with-special-characters"></a>**An id that holds a `?`, a `;` or a blank at an end is refused before a
  request is made, in the deletes of scripts, custom nodes and new-style
  mappings, in the internal role functions and in the service functions.** The
  request path guard leaves these characters alone, and the id of a script, a
  custom node, a mapping, an internal role or a service often comes from a list
  that the tenant gave, so no caller sees it. A plain id is one segment of a
  request path (not empty, not `.` or `..`, no slash, backslash, `?`, `#`, `%`
  or control character, no lone surrogate, no blank at either end) that holds
  no `;`. What is refused now, with an `Error` that says what an id has to be
  and never holds it, wrapped in the `FrodoError` of the function:
  `deleteScript`, `deleteScripts` and `deleteScriptByName` (the id of the
  script); `deleteCustomNode` (the id as it was given or as the tenant lists it
  for the display name, checked before the version suffix `-1` is added to a
  service name, so `x ` is refused and no longer sent as `x -1`) and
  `deleteCustomNodes`; `deleteMapping` and `deleteMappings` (the name after
  `mapping/` of a new-style mapping, which the documentation of `deleteMapping`
  already promised); `readInternalRole`, `createInternalRole` (also the `_id` of
  the data), `updateInternalRole`, `deleteInternalRole`,
  `deleteInternalRoleByName`, `deleteInternalRoles`, `exportInternalRole`,
  `importInternalRole` and `importInternalRoles` (an id that holds a `;`: the
  other characters were refused already; an entry of the import data that is
  refused fails like an entry that the tenant refuses with an HTTP error); and
  `exportService`, `exportServices`, `getFullServices`, `deleteFullService`,
  `deleteFullServices`, `deleteServiceNextDescendent` and
  `deleteServiceNextDescendents` (the id of the service; the one id of a
  service that holds a slash, `federation/<name>`, is checked as the name after
  the prefix, and any other slash is refused). The pull of services
  (`pullServicesConfig`) reads every listed service through the same check, so
  for a listed service id that is not a plain id (`a;b`, `a?x`, ` a`) it now
  gives an `unreadable` finding and no file, where it wrote `a;b.json` for
  `a;b` and, for `a?x`, a file `a.json` that held the service `a` (the wrong
  object under a wrong name). In a function that works through a list, an entry
  whose id is refused is one failed item: nothing is requested for it, the
  others are tried or not exactly as they are when a request fails, and the
  result has the same shape. A plain id sends the request that it always sent.
  The check sits where the path is built, so it also refuses an id that a
  caller types: `deleteScript(id)`, `deleteCustomNode(id)` and
  `deleteMapping('mapping/<name>')` refuse the same ids as their by-name and
  list functions. The reads and the updates of scripts, custom nodes and
  mappings by a typed id are not changed. A push of internal roles from a file
  set goes through the role functions, so a role file whose `_id` holds a `;` is
  now refused (an error for that file, no request, the other files are pushed);
  the pull of roles still writes a file for such a role, so the two do not
  round-trip. Known gap, not changed: the functions that write a service
  (`putService`, `putServiceNextDescendent`) do not check the id, so
  `importService` with `clean` on is refused for an id that is not a plain id
  (the delete that comes first refuses it, nothing is sent) while
  `importService` with `clean` off sends the write for it as the file holds it
  (`a;b`, `a?x`, ` a` and `a/b` are all sent). The other deletes by name
  (realm, resource type, application, IGA) are not changed either; the type and
  the id of a next descendent are still encoded into one segment each. What to
  change: a caller that gave one of these functions an id with a `?`, a `;` or a
  blank at the start now gets an error and no request; give the id as the
  tenant spells it, without them. The
  decision is the proposed record
  https://github.com/rockcarver/frodo-lib/blob/main/decisions/0032-an-id-from-a-tenant-listing-is-refused-when-it-holds-a-question-mark-a-semicolon-or-a-blank-at-an-end.md
  (an id from a tenant listing is refused when it holds a question mark, a
  semicolon or a blank at an end).

- <a name="empty-valid-attributes"></a>**A write that the server refuses with an empty list of valid attributes is
  not repaired.** When the server answers a write with 400 "Invalid attribute
  specified." and names the attributes it accepts,
  `frodo.oauth2oidc.external.updateSocialIdentityProvider`,
  `frodo.cloud.adminFed.updateAdminFederationProvider`,
  `frodo.oauth2oidc.client.updateOAuth2Client`,
  `frodo.oauth2oidc.issuer.updateOAuth2TrustedJwtIssuer` and
  `frodo.authn.journey.importJourney` (for a node, an inner node and the tree)
  leave out every attribute that is not in the list and write the object again.
  When the list was empty, that left out every attribute and wrote the object
  with nothing of what the caller sent: `{}` for a provider, `_id` and `_type`
  for an administrator federation provider or an issuer, `_id` for a node, an
  inner node or a tree, and sections without attributes for an OAuth2 client.
  The create and import functions of the same modules go through these
  functions and had the same result. A write is now repaired only when the list
  is a non-empty array of names. With an empty list, a value that is not an
  array, a list with a member that is not text, a list with a hole, or a list
  that the answer does not hold as plain data (inherited, or behind a getter),
  nothing is left out and nothing is written a second time: the call fails with
  a `FrodoError` whose cause is the error of the first request, as it does for
  any other refusal, and the object that was passed in keeps its attributes. A
  list that holds names is used as before, also when none of the names is an
  attribute of the object, unless it leaves nothing of the object but its
  `_id`, `_type` and `_rev` (the next entry). A script that relied on the second
  write after an empty list has to send an object that the server accepts. See
  [the issue](https://github.com/rockcarver/frodo-lib/issues/1275).

- <a name="unknown-valid-attributes"></a>**A write that the server refuses with a list of valid attributes that names
  none of the attributes of the object is not repaired either.** The functions
  of the previous entry leave out every attribute that is not in the list and
  write the object again. When the list named attributes but none that the
  object has, that wrote the object with nothing of what the caller sent (an
  empty object for a social identity provider, only `_id` and `_type` for an
  administrator federation provider or an issuer, only `_id` for a node, an
  inner node or a tree, and sections without attributes for an OAuth2 client),
  and the stored object was replaced with it. The call now fails instead, when
  the write would leave no member other than `_id`, `_type` and `_rev`: it
  throws a `FrodoError` whose cause is the error of the first request, nothing
  is written a second time, and the object that was passed in keeps its
  attributes (for an issuer the message says that the server accepts none of
  its attributes). A member that JSON leaves out, such as one whose value is
  `undefined`, does not count as a member. For an OAuth2 client, the attributes
  of its sections count, and so does a member that is not a section. A list that
  names at least one other attribute of the object is used as before: the
  second request is the same, also when only one attribute is left and for a
  list of any length, except for an OAuth2 client that has a getter among its
  own members, which is refused because the repair does not run code of the
  object. Only an attribute that the object owns counts, so a list that names
  `toString` or `constructor` does not keep an object that does not have it. A
  script that relied on the second write has to send an object that the server
  accepts. See
  [the issue](https://github.com/rockcarver/frodo-lib/issues/1275).

- <a name="profile-governance-status"></a>**A connection profile keeps only what was found out about Identity
  Governance.** `frodo.conn.saveConnectionProfile` used to save `isIGA: false`
  for a PingOne Advanced Identity Cloud environment whose status was not known
  (saved without a login, or by the save that a login makes before it finds the
  status out), and `loadConnectionProfileByHost` used to set `false` for a
  profile without a deployment type. In both cases the environment was taken to
  have no Identity Governance from then on, because a login only asks when the
  status is not known. An unknown status is now neither saved nor loaded as
  `false`: a later login asks for the scopes of service accounts to find it
  out, and a save that does not know it keeps what the profile holds. A stored
  `false` is not used any more, see the next item.

- <a name="stored-governance-true"></a>**Only a stored `true` says from a connection profile whether an environment
  has Identity Governance.** `loadConnectionProfileByHost` no longer applies a
  stored `false`, which a profile can hold without anybody having found it out:
  the login determines the status from the scopes of service accounts. A read
  that fails, or answers no scope, leaves the status unknown. It used to take the environment to have no Identity Governance, so
  that a delete of all endpoints, schedules, email templates or configuration
  deleted what Identity Governance provides. Such a delete now leaves them, and
  nothing is saved. A browser or device login does not read the scopes: there the
  status stays unknown unless the profile holds `true`. Where a profile held
  `false` for an environment with Identity Governance, a full export and the
  application functions now include the parts of Identity Governance. The
  environment variable `FRODO_IGA` still decides where it is set: set it to
  `false` to keep those parts out.

- <a name="governance-status-per-host"></a>**The Identity Governance status belongs to the host that it was determined
  for.** A state that moved to another host, by `setHost` or by
  `loadConnectionProfileByHost` on an instance that had logged in, kept the
  status of the first host, so that a delete of all on an environment with
  Identity Governance could delete what that provides. On another host the status
  is now unknown until a login, or a profile that holds `true`, determines it.

- <a name="deployment-type-per-host"></a>**A detected deployment type belongs to its host too.** A type that a login
  detected, or that a connection profile gave, stayed when the state moved to
  another host. After a ForgeOps or classic host, a Cloud environment was then
  taken for one of those: the service account was not used, it had no Identity
  Governance, and a delete of all could delete what that provides. Such a type is
  now not given on another host, where the profile or the login determines it. A
  type that the caller sets, with `setDeploymentType(type)` or when the instance
  is made, still holds on every host; `setDeploymentType(type, true)` marks a
  type that was found for the host that the state has.

- <a name="delete-all-managed-objects"></a>**A delete-all of managed objects reads every id before it deletes any, and a
  failed read deletes nothing.** `frodo.idm.managed.deleteManagedObjects` and
  `frodo.idm.managedSystem.deleteManagedSystemObjects` (and the MCP capabilities
  `idm.managed.deleteManagedObjects` and
  `idm.managedSystem.deleteManagedSystemObjects`) used to delete the objects of
  a page before they asked for the next page. When the paged results cookie of
  the tenant is a position in the list and not a key, the deletes moved the list
  forward and the next page skipped as many objects as were deleted, so a call
  could return a count and leave matching objects behind. They now read the ids
  of every matching object first (the ids only, one page after the other until
  the list ends, with the filter evaluated on that read) and then delete from
  that list, so the result does not depend on the cookie. What changes for a
  caller: (1) if the ids cannot all be read (the request fails, the answer is
  not a page of objects with an id each, the last page says that more results
  remain, a paged results cookie does not move on, or the list has more than
  1,000 pages of 1,000 ids, which is one million ids; a tenant that caps the page
  size below 1,000 reaches that bound with fewer objects), nothing is deleted
  and the call throws a `FrodoError` that says `Successfully deleted 0 objects`;
  before, the objects of the pages that were read were already deleted, a page
  that could not be read ended the loop, and there was no bound; (2) an object
  that cannot be deleted no longer stops the rest of its page: every object is
  tried, the error lists the first 100 failures and one last error that counts
  the failures that are not listed, and its message says how many objects were
  deleted; (3) an object that is listed twice is deleted once; (4) an object
  that is already gone when its turn comes, because someone else deleted it or
  an earlier delete did, counts as one that failed. The return value and the
  message of the error are otherwise the ones they were.

- <a name="seven-more-secret-names"></a>**The file-set pulls look at seven more member names for a secret.** The pulls
  `frodo.idm.connector.pullConnectorDefinitionsConfig`,
  `frodo.idm.remoteProxy.pullRemoteProxiesConfig`,
  `frodo.idm.config.pullConnectorServersConfig` and
  `frodo.idm.config.pullIdmAuthenticationConfig` decided by the name of a member
  whether it holds a secret, and knew five names: `key`, `secret`, `password`,
  `sharedKey` and `clientSecret`. They now know twelve: `apiKey`,
  `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`,
  `privateKey` and `token` are added, in any case and with or without `_` and
  `-` (`api_key` and `ACCESS-TOKEN` count). A name is taken
  whole and never by a part of it, so `tokenEndpoint`, `tokenType`,
  `privateKeyId` and `headerPassword` are still not looked at. What a pull does
  at a member with one of the seven names is what it did for the five: for a
  connector definition, below `configurationProperties` and at any depth, a
  text that is not empty and not a reference (and a reference with a default,
  `&{name|value}`) is replaced by a reference to an ESV,
  `&{esv.connector.<name of the connector>.<place of the value>}`, with a
  `notice` finding that names the place and never the value; a member of the
  connector itself outside `configurationProperties`, such as a property in the
  schema of an object type, is not looked at. A remote proxy is walked the same
  way at any depth and gets `&{esv.remote.proxy.<name of the proxy>.<place of
  the value>}`. For the connector servers and the IDM authentication
  configuration, a member with one of the names, at any depth, has to be absent,
  a reference `&{name}` or an encrypted value in the shape that IDM writes
  (`{ "$crypto": ... }`); anything else, an object that holds no secret as well,
  makes the pull write no file and own no folder and give one `refused` finding
  that names the first place and counts the others. An encrypted value stays as
  it is where the pull keeps it and is replaced where the pull replaces every
  encrypted value, as before. A caller whose pull wrote such a member as the
  tenant had it now gets a reference in its place (and has to put the value into
  the ESV of that name before the push), or, for the connector servers and the
  IDM authentication configuration, a refused pull: move the value into an ESV
  and write `&{esv.<name>}` in its place, or let the tenant encrypt it, and pull
  again. A member that has one of these names and is no secret (a public
  identifier that is called `token`, say) is treated like a secret, because the
  rule goes by the name; it has to be renamed in the configuration of the
  tenant. The names of the five are not changed, the push is not changed, and
  no other name is looked at: the declaration of a connector of which of its
  properties are secret is not used, which would be a later change. See
  [the issue](https://github.com/rockcarver/frodo-lib/issues/1303).

- <a name="further-secret-names"></a>**The file-set pulls treat more member names as secrets.** Added to the names
  of the entry above, in any case and with or without `_` and `-`:
  `proxyPassword`, `httpProxyPassword`, `trustStorePassword`,
  `alternateKeyStorePassword`, `clientCertPassword`, `domainConnectPassword`,
  `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`,
  `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`,
  `oauthClientSecret`, `oauthRefreshToken`, `adminApiKey`,
  `aicClientPrivateKey`, `jwtKey`, `jwtPem` and `toolsInventoryUrl`. A name is
  still taken whole. A pull does at these names what it does at the others: the
  connector definitions, the applications and the remote proxies put a reference
  to an ESV in the place of a value (the SAML2 providers put a variable); the
  connector servers, the IDM authentication configuration, the service objects and the
  telemetry exporters refuse the object when such a member holds a text or a
  number in the clear (a boolean, and a list or an object that holds no text and
  no number, at one of these added names are written, as before); and the digests of the security checks
  count such a member as present or absent. Before you push a file that has a
  reference, the ESV of that name has to hold the value, as for the other names.
  A push writes what the file holds, as before.
- <a name="empty-members-not-secret"></a>**A member that is `null` or an empty text holds no secret for the connector
  servers and the IDM authentication configuration.** `pullConnectorServersConfig`
  and `pullIdmAuthenticationConfig` write such a member with one of the names as
  the tenant has it, as the other pulls do, instead of refusing the object. A
  server entry that was made from the template of IDM has `proxyPassword: null`.
- <a name="hidden-secret-names"></a>**The curl output and the views of errors hide the names that the pulls take
  for secrets.** Each of those names is hidden there too, except `key`, which is
  hidden as the key of an entry of `remoteConnectorServers`.
- <a name="hidden-key-sets"></a>**The curl output and the views of errors replace a key set that holds private
  or secret key material.** The lines that `curlirize` prints, what is printed
  with the answer to a failed request, and `toJSON` and `util.inspect` of an
  error show `<redacted>` for a member called `jwkSet` or `jwks` that holds a
  private or symmetric key, a PEM private key, or a text that cannot be read as a
  key set. A set of public keys and a reference in the place of a set are shown
  as they are. The request that is sent is not changed, and the switch that shows
  secrets in the curl output (`setCurlirizeSecrets`) shows the set too.

- <a name="push-kba-config"></a>**`frodo.idm.config.pushKbaConfig` takes the reader only.** It used to take an
  optional `resultCallback` as its second argument and told it once how the push
  ended: the error, or the answer of the tenant to the write. The argument is
  gone. TypeScript refuses a call that passes it, with the error
  `Expected 1 arguments, but got 2`. JavaScript ignores it: the call works, the
  callback is never called, and there is no error and no warning, so a caller
  that counted on it sees its own counters stay at 0, and a callback that threw
  to end the push no longer ends it. What the callback was told for a failure is
  the `error` of the one `PushOutcome` that the function returns, under the id
  `selfservice.kba`, or under the path of the file when the file could not be
  used; nothing is thrown for it, as before. What it was told for a success, the
  answer of the tenant to the write, is not returned: read the entity with
  `frodo.idm.config.readConfigEntity('selfservice.kba')`. The optional
  `resultCallback` is also gone from the registry type of a push
  (`FileSetPush`), which no other push used. The function exists only in the
  5.0.0 prereleases, from 5.0.0-57, and the outcomes of a call without a
  callback are unchanged. See
  [the issue](https://github.com/rockcarver/frodo-lib/issues/1204) and
  [the push of a file set takes no per-object result callback](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0033-the-push-of-a-file-set-takes-no-per-object-result-callback.md).

- New in 5.x: `frodo.cloud.variable.pullVariablesConfig` and
  `pushVariablesConfig` (the ESV variables, Cloud only). They carry the logic that
  the config-manager commands of frodo-cli had for the variables, with the files
  that the commands wrote, `esvs/variables/<id>.json`. Nothing is removed, and the
  functions differ in these ways, so a command line that moves to them changes
  with them:
  - A file never holds the value of a variable. Its member `valueBase64` is the
    placeholder `${ESV_<ID>}`, the id in capital letters with each `-` written as
    `_`, and a push fills it from the value that the state holds for that name.
    The pull sends one request, the list of the variables, and never reads a
    variable one by one, so it never has a value to write.
  - A variable without a description gets a file (the command threw for it), and
    every `${` of a description is escaped, so that a push reads it as text.
  - A variable that cannot be written is a finding, and the other variables are
    written: an id that is not one name, a placeholder that is not made of capital
    letters, digits and underscores, a placeholder that another variable has too
    (the id that sorts first keeps it), a description or an expression type that
    is not a text, and an entry that is no object. A list that the tenant cuts (it
    says that more results remain, or gives a cookie) is one finding, and the file
    set then owns no folder.
  - A push reads a variable and writes it only when it differs from the tenant's,
    so a second push of the same files sends no update (the state option that
    forces updates sends the update without the read). A variable that the tenant
    does not hold is created. The id is the `_id` that the file holds and never
    the name of the file. The outcome is a `PushOutcome` for each variable, which
    says that it was pushed, skipped or failed; the three words that the command
    printed (unchanged, updated, pending restart) are not part of it, and nothing
    is applied or restarted.
  - A push refuses a variable whose description or other text names an ESV that
    the tenant does not hold (`&{esv.<name>}` with no default), as every other
    push of a file set does, unless the state option that allows unresolved ESV
    placeholders is on. Every usable variable file of the push counts as held for
    the whole run, also one whose own write then fails or that the check refuses
    (a full import follows the same rule), so one variable may name another.
  - A push writes the variables in the order of their ids (the command went in
    the order of the file names).
  - A pull gives an id that does not fit in a file name a shortened file name that
    ends with a checksum of the whole id; a push reads the id from the file,
    never from its name.
  - A push refuses a file whose `_id` is not one name that a request path can
    hold (the command sent whatever `_id` the file held).
  - A push fills the placeholders of a file before anything of it is read, so a
    placeholder can stand without quotes for a whole value
    (`"valueBase64": ${ESV_A}`) and can make the `_id` (`esv-${ENV}-url`), as
    with the command. The filled `_id` is checked like any other. Earlier 5.0.0
    prereleases with this push refused both.
  - A value that stands without quotes has to be one JSON value (a text in
    quotes, for instance) and stand where a value stands, a member name cannot
    hold a placeholder, and once the placeholders are filled no object of a file
    may write a member name twice (the command took the later one without a
    word). The command put any text in, so a value could add or replace a member
    (the `_id` too), name one or follow a value; such a file is now an error of
    its own and nothing is sent for it.
  - A file is read when its name ends in `.json` in any letter case, as the
    command read it (earlier 5.0.0 prereleases with this push read the lower-case
    ending only). Two files whose names differ only in the case of the ending are
    both errors, so that neither is picked without a word.
  - A folder whose name ends in `.json` is passed over without a word (the
    command reported it as a file that it could not read).
  - Of two files that hold one `_id` the first in the order of the paths is
    written and the later one fails (the command wrote the later one without a
    word).
  - A value that stands inside a string is read by the rule of the imports (see
    the entry about values inside a string above), where the command filled it
    into the JSON text of the file without escaping, so it can no longer add or
    replace a member of a variable.
  - Both functions take an optional `select`, `{ id }`, to narrow the file set or
    the push to one variable; a name or prefixes are refused.

- New in 5.x: `frodo.saml2.circlesOfTrust.pullCirclesOfTrustConfig` and
  `pushCirclesOfTrustConfig` (the SAML circles of trust, every realm, every
  deployment). They carry the logic that the config-manager commands of frodo-cli
  had for circles of trust, with the files that the commands wrote,
  `realms/<realm folder>/realm-config/saml/COT/<name>.json`. Nothing is removed,
  and the functions differ in these ways, so a command line that moves to them
  changes with them:
  - A `${` in a text of a circle is written escaped and comes back as typed on a
    push. The command wrote it raw, and a push tried to fill it.
  - A circle whose id is no file name (one that holds `C:`) gets an encoded file
    name (`ABC%3Ax.json`); the command skipped it with a warning when it pulled
    every circle.
  - An id that holds `?`, `#` or `%`, or starts with a blank or `;`, is a finding
    and no request is sent for it; the command put it into the path of a request.
  - Of two files with one `_id`, or with ids that differ only in case, the first
    is written and the later one fails; the command wrote one circle for one id
    and kept the file that it read last.
  - The circles of a realm are written in the order of their ids; the command
    wrote them in the order of their files (ids that are whole numbers first).
  - A file without `_id` now fails; the command asked the tenant to create a
    circle named `undefined` for it.
  - A file without `trustedProviders` is written without the member (the command
    threw for it when the realm had providers), and a file whose
    `trustedProviders` is not a list of texts fails.
  - A push reads the SAML2 providers of a realm once, leaves out a member that is
    no provider of the realm, creates a circle, and only adds to a circle that
    exists the members that it lacks. Each circle has its own outcome. The realms
    are visited in the order of their names (the root realm first); the argument
    `realmOrder` `folder-name` visits them in the order of their folders.
  - A pull takes an optional `select`, the ids of the circles of trust of each
    realm: it reads each named circle by its id and lists none.
  - The value of a placeholder inside a string of a file is read by the rule of
    the imports (see the entry about values inside a string above), where the
    command filled it into the JSON text of the file without escaping, so it can
    no longer add or replace a property of a circle.

- New in 5.x: `frodo.cloud.telemetry.pullTelemetryConfig` and
  `pushTelemetryConfig` (the telemetry log exporters, Cloud only). They carry the
  logic that the config-manager commands of frodo-cli had for them, with the files
  that the commands wrote, `telemetry/<category>/<id>.json`, and the same
  placeholders for the header values, `${TELEMETRY_HEADER_<CATEGORY>_<ID>_<HEADER>}`.
  Nothing is removed. Both take the category first, `otlp` or `splunk` (all
  categories when it is left out; another value is refused, where the command
  found nothing), and an optional `select`, `{ id }`. The functions differ from
  the commands in these ways:
  - A secret is never written: an exporter whose `token`, `basicAuth.password` or
    another member whose name holds a secret is in the clear (not empty, and not a
    reference `&{name}` or an encrypted value), or whose endpoint holds a user name
    or a password, gets no file and one finding.
    The header values are placeholders, as before. A push sends what the file
    holds, secrets included.
  - A pull writes every other `${` of an exporter, in a text or in a member name,
    as `\${`, so that a push reads it as text (the command wrote it as it was, and
    its push read it as a placeholder).
  - An exporter that cannot be written is a finding, and the others are written:
    an id that is not one name that a request path can hold, a member named
    `__proto__` (the command dropped such a header without a word), headers that
    are not an object, a header name that a placeholder cannot hold (a `}`, a
    `${`, a quote, a backslash, a control character or a line separator), two
    headers with one placeholder name, or a header whose placeholder another
    exporter has already. A category that the tenant adds is a notice (the command
    failed for it). The file set owns the folder `telemetry/<category>` of each
    category that the answer holds and whose every exporter was written.
  - An id with a `;` is not one name here: a pull gives no file for it and a push
    refuses it (the command wrote `a;b.json` and sent its write to `.../a;b`).
  - A second exporter with the id of another, or with a file name that is the
    other's on a file system that ignores case, is a `collision` of the pull. Of
    two with one id the first in the answer is written (the command wrote the later
    one over it and said nothing); of two ids that differ only in case the one
    that sorts first is written (the command wrote the one that the answer listed
    first and failed the other).
  - The category of a file is its folder, exactly `otlp` or `splunk`: a folder
    with another name that holds a `.json` file is the error of one outcome, and
    nothing is sent for it (the command sent its files to that path).
  - A push refuses a file that holds no `id` of its own (the command wrote it to
    an exporter named `undefined`), an `id` that is not one name (the command sent
    a slash or a question mark). The id is the one that the file holds once its
    placeholders are filled and never the name of the file, and the later of two
    files of a category with one id fails.
  - A push refuses a file that holds a member named `__proto__` (the command sent
    the file without that member and said nothing).
  - A push refuses an exporter whose text names an ESV that the tenant does not
    hold (`&{esv.<name>}` with no default), as every other push of a file set
    does, unless the state option that allows unresolved ESV placeholders is on.
  - A push writes the exporters of `otlp` before those of `splunk`, each in the
    order of the ids (the command went in the order of the file names). The
    outcome of a file is a `PushOutcome` with the id `<category>/<id>`, or the
    path of a file that could not be used. A tenant that allows one exporter
    refuses the next, which is the error of its outcome; the others are written.
  - `select` matches the `id` that a file holds. The command picked the file by
    its name, `<id>.json`, so a file whose name is not its id is selected by the
    id in it, not by the name.
  - A pull gives an id that does not fit in a file name a shortened file name that
    ends with a checksum of the whole id.
  - The value of a placeholder inside a string of a file, such as that of a
    header, is read by the rule of the imports (see the entry about values
    inside a string above), where the command filled it into the JSON text of
    the file without escaping, so it can no longer add or replace a member of an
    exporter, such as `endpoint`.

- New in 5.x: `frodo.saml2.entityProvider.pullSaml2ProvidersConfig` and
  `pushSaml2ProvidersConfig` (the SAML2 entity providers, every realm, every
  deployment). They carry the logic that the config-manager commands of frodo-cli
  had for the providers, with the files that the commands wrote,
  `realms/<realm folder>/realm-config/saml/hosted/<name>.json` and
  `.../saml/remote/<name>.json`, each with `config` and `metadata`. Nothing is
  removed, and the functions differ in these ways, so a command line that moves to
  them changes with them:
  - A secret is never written in the clear
    ([secrets are never exported in the clear](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)):
    a value at a member whose name holds a secret, such as the secret of an
    application of secure attribute exchange
    (`applicationSecurityConfiguration`) or a password of basic authentication,
    is written as a variable,
    `${SAML_PROVIDERS_<REALM>_<HOSTED or REMOTE>_<ENTITY ID>_<PLACE>_<CHECKSUM>}`
    (cut when it is longer than 100 characters), with a `notice` finding that
    names the place and the variable and never the value. A push fills it with
    the value of that name, as it does the variables of the OAuth2 clients and of
    the agents. A SAML provider is dynamic configuration, in which AM substitutes
    no reference to an ESV. A member called `key` is no secret: it names an entry
    of a map.
  - A push refuses a provider that holds a reference to an ESV (`&{esv.<name>}`)
    at a secret, as the file holds it or as a placeholder filled it. The error
    names the place and what to write there, nothing is sent for the provider,
    and a push of applications refuses the application.
  - **A tree that a prerelease of 5.0.0 pulled holds such references**
    (`&{esv.saml.provider...}`). Pull the providers and applications again, or
    write a variable in place of each.
  - A push checks each provider for the other ESVs that it names, and writes none
    that names one that the tenant does not hold.
  - The id of a provider is `config.entityId` once its placeholders are filled, so
    an entity id can be a value of the environment, as with the command. The
    request is made for its base64url and a file without `config._id` is written
    for its entity id. A file whose `config._id` is another one is refused, unless
    a placeholder made the entity id: that `_id` is the one of the environment
    that the file was pulled from, and is not sent. The command sent the update of
    a provider to the `_id` of its file.
  - An entity id that holds `${`, a control character or a lone surrogate is not
    written: a pull leaves such a provider out with a `refused` finding and sends
    no request for it (the command wrote its file), and a push refuses a file
    whose entity id is like that once it is filled.
  - A remote provider without metadata is refused; the command updated it with
    its configuration alone. A `metadata` that is not a text is refused.
  - Of two files of one realm with one entity id once it is filled (also one
    hosted and one remote, or ids that differ only in case), the first is written
    and the later fails; the command wrote both and kept the one that it wrote
    last.
  - Two providers whose files would have one name (entity ids that the file name
    makes alike, such as `urn:a:b` and `urn_a_b`, or that differ only in case)
    give one file and a `collision` finding for the later, where the command
    failed the later one.
  - A file name that does not fit is shortened and ends with a checksum of the
    complete entity id
    ([a name that does not fit is shortened](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md));
    the command cut it first and took the checksum of the cut, so two long ids
    that start alike had one name. Such a file gets a new name at the next pull.
  - A push writes the providers of a realm hosted before remote, each in the
    order of their entity ids; the command wrote each folder in the order of its
    file names. The realms are visited in the order of their names (the root
    realm first); the argument `realmOrder` `folder-name` visits them in the
    order of their folders.
  - A pull of every provider lists a realm once and reads each provider by that
    list; the command asked for each provider again by its entity id. A pull
    takes an optional `select`, the entity ids for each realm: it asks for each
    named provider, lists none, and the file set owns no folder. A push takes
    `select` too and writes only the files of those providers. A realm of a
    selection is compared by its folder (`/alpha` is `alpha`), and a provider
    that is named in a realm that is not read (the root realm of a Cloud
    deployment, or a realm that the realm argument leaves out while the selection
    names none for that one) is reported.
  - The read of the entity ids of the providers of a realm, which the push and
    the import of circles of trust use, now fails for a list with an entry that
    holds no entity id of its own.
  - The value of a placeholder inside a string of a file is read by the rule of
    the imports (see the entry about values inside a string above), where the
    command filled it into the JSON text of the file without escaping, so it can
    no longer add or replace a property of a provider. The XML of `metadata` is
    the content of a string, so a value that is put into it can still change the
    XML.

- New in 5.x: `frodo.authz.policySet.pullPolicySetsConfig` and
  `pushPolicySetsConfig` (the authorization policies: the policy sets of every
  realm, their policies and the resource types that the policies use, every
  deployment). They carry the logic that the config-manager commands of frodo-cli
  had for authorization policies, with the files that the commands wrote below
  `realms/<realm folder>/authorization`: `policy-sets/<set>/<set>.json`,
  `policy-sets/<set>/policies/<policy>.json` and
  `resource-types/<name>.json`. Nothing is removed, and the functions differ in
  these ways, so a command line that moves to them changes with them:
  - A `${` in a text is written escaped and comes back as typed on a push. The
    command wrote it as it was, and its push tried to fill it.
  - A resource type that more than one policy uses is read and written once (the
    command read it for each policy).
  - What cannot be read or written is a finding, and the rest is pulled. A policy
    whose resource type cannot be read is not written (the command failed the
    whole set, after writing some of its files). A list of policy sets or
    of the policies of a set that the tenant cuts (more results remain, or a
    cookie) is a finding, and nothing of that list is written (the command wrote
    the first page).
  - A set, a policy or a resource type whose name or `uuid` is not one name that a
    request path can hold (a `?`, `#`, `%`, a leading `;`, a blank at either end)
    or holds `${` is a finding of a pull, and no request is sent for it (the
    command put such a name into the path of a request). A `;` after the start of a
    name is sent as it is, as by every file-set type. A name that holds `C:`
    gets an encoded file name (the command skipped it with a warning when it
    pulled every set).
  - Of two objects whose files are one file on a file system that ignores case,
    the one whose id sorts first is written and the other is a `collision`.
  - A realm of a pull, or a realm folder of a push, that is not the name of a
    realm is a finding or the error of an outcome, and nothing is sent for it (the
    command failed it in a pull and sent its requests in a push). Realms with one
    folder (`/` and a realm named `root`, or folders that differ only in case) are
    neither pulled nor pushed, and each gets the same finding or error (the
    command's push sent both of two folders that differ only in case).
  - A pull owns the folders `policy-sets` and `resource-types` of each realm that
    it read without a finding (the command never removed a file).
  - A push reads all the files before it writes the first object. It writes each
    realm's resource types, then its sets, then its policies, and a failure in one
    of these steps stops the later steps of that realm, as before. A file that
    cannot be used is the error of its own outcome and counts as such a failure:
    the command wrote nothing for a realm that had such a file, the push still
    writes the objects of the steps before it.
  - A push refuses a file whose name or `uuid` is not one name once its
    placeholders are filled, a set file that does not lie in the folder of its
    name, a policy that does not lie in the folder of the set that its
    `applicationName` names (the command took all of these), and the later of two
    files with one name or `uuid`, also in another case (the command wrote the one
    that it read last). An entry of `policy-sets` that is no folder is ignored
    (the command failed the realm).
  - A push refuses an object whose text names an ESV that the tenant does not hold
    (`&{esv.<name>}` with no default), as every other push of a file set does,
    unless the state option that allows unresolved ESV placeholders is on.
  - A push gives one `PushOutcome` for each file, which says that the object was
    pushed, skipped or failed. An object that does not differ from the tenant's is
    not written and counts as pushed (the command printed how many of each sort it
    had written). A file set without a `realms` folder gives no outcome (the
    command failed), and a push can be narrowed to one realm (the command pushed
    every realm).
  - Both functions take an optional `select`, the names of the policy sets for
    each realm, which is what the file that the command took for a pull held. A
    pull that was given one reads each named set by its name and owns no folder.
    A push reads the folders of the named sets, and of the resource types writes
    those that the named sets and their policies use. There is no selection of a
    single policy: a caller narrows the result itself. A pull with a selection
    reads the realms in the order of their folder names and the sets of a realm in
    the order of their names, each once (the command followed its file and read a
    repeated name twice).
  - The value of a placeholder inside a string of a file is read by the rule of
    the imports (see the entry about values inside a string above), where the
    command filled it into the JSON text of the file without escaping, so it can
    no longer add or replace a member of an object, such as the `actionValues`
    of a policy.

- New in 5.x: `frodo.cloud.iga.workflow.pullIgaWorkflowsConfig` and
  `pushIgaWorkflowsConfig` (the IGA workflows, Cloud with IGA only). They carry
  the logic that the config-manager commands of frodo-cli had for IGA workflows,
  with the files that the commands wrote below `iga/workflows`:
  `<workflow>/<workflow>.json`, `<workflow>/steps/<display name> - <step>/` with
  the JSON of the step and the script of a script task, and the same file names.
  Both send the requests that the commands sent: the pull one list request, the
  push one publish (or, with `draft`, one update) for each workflow. Nothing is
  removed, and the functions differ in these ways, so a command line that moves to
  them changes with them:
  - A `${` in a text of a JSON file is written escaped and comes back as typed on a
    push. The command wrote it as it was, and its push tried to fill it. A script
    file is written and read as it is, as before.
  - A workflow with a draft and a published version is written from the published
    one, and the draft that is left out is a `notice` finding (the command wrote
    both into one folder, and the one that came later in the list won). A version
    that the answer holds twice is a `collision`, and the first one is written.
  - What cannot be written is a finding, and the rest is pulled: an id that is not
    one name that a request path can hold, a name that is not a text or is `.` or
    `..`, a step without a name, two steps of one workflow or two workflows whose
    folders are one on a file system that ignores case (the id that sorts first
    keeps the folder), a script that is not a text. The command failed such a
    workflow, or wrote it anyway (with `undefined` or `[object Object]` in a folder
    name, or with JSON in the script file). A workflow without a `steps` member is
    written (the command failed it).
  - The file set owns the folder `iga/workflows` when nothing but notices was
    found, also when the read only workflows are left out. The command never
    removed a file.
  - `includeReadOnly` is what the command called "include immutable". The pull of a
    tenant without IGA is one `notice` with an empty file set (the command refused
    it with a message).
  - A push reads the folders and the steps in the order of their names, as the
    command did. A workflow that is read only is a `skipped` outcome (the command
    printed that it skipped it). As with the command, a draft that the tenant holds
    besides a published workflow is not read, kept or written again.
  - A push refuses a folder whose script reference names a file that is not there
    (the command sent the reference object to the tenant), a reference that a
    placeholder makes, a JSON file that is not an object, an id that is not one
    name once its placeholders are filled, and the later of two folders
    with one id, also in another case (the command wrote both). A pull writes two workflows whose ids differ only in
    case, each into its folder, with no finding, and a push of that file set
    writes the first folder and refuses the second.
  - A push refuses a workflow whose text names an ESV that the tenant does not
    hold (`&{esv.<name>}` with no default), scripts included, as every other push
    of a file set does, unless the state option that allows unresolved ESV
    placeholders is on.
  - A push gives one `PushOutcome` for each folder, with the workflow id, or the
    path of a folder that could not be used. It gives no outcome for a file set
    without an `iga/workflows` folder (the command failed), and one skipped outcome
    on a tenant without IGA.
  - Both functions take an optional `select`, the `id` or the `name` of one
    workflow. A pull that was given one reads the list as before, keeps the files
    of the selected workflow and owns no folder. It matches the version that it
    would write, so a name that only a left out draft holds finds nothing (the
    command matched any version). A push that was given one writes the folder of
    the selected workflow only.
  - The value of a placeholder inside a string of a file is read by the rule of
    the imports (see the entry about values inside a string above), where the
    command filled it into the JSON text of the file without escaping, so it can
    no longer add or replace a member of a workflow, such as a step.

- New in 5.x: `frodo.idm.managed.pullServiceObjectsConfig` and
  `pushServiceObjectsConfig` (service objects: single managed objects, such as
  service accounts or roles, that a search finds; Cloud and ForgeOps). The types
  `ServiceObjectsSelection` and `ServiceObjectSearch` are exported as types. They
  carry the logic that the config-manager commands of frodo-cli had for service
  objects, with the files that the commands wrote,
  `service-objects/<managed object type>/<search value>.json`. The pull takes
  what the file of searches of the command held (the selection); the push takes a
  reader and every file of the file set. Nothing is removed, and the functions
  differ in these ways, so a command line that moves to them changes with them:
  - The search value is escaped in the query filter, so a quote or a backslash in
    it is part of the value (the command put it into the filter as it was, which
    broke the filter or changed what it searched for).
  - `searchField` and every entry of `fields` have to be names of properties
    (`fields` can hold `*`), and a search that has another text is refused with no
    request (the command put them into the request as they were). A search that
    names no `fields` asks for every property (`*`); the command sent an empty
    `_fields`.
  - A search is one request, the first page: a page that holds one entry and says
    that more remain is a failure, as is no entry or more than one (the command
    read every page before it counted). The message is
    `N entries found, expected 1`, or `N or more entries found, expected 1`; a
    failed request is `the search failed (HTTP <status>)`, without the text of
    the answer of the tenant, which the command printed.
  - An empty search value, or one that leaves no file name, is refused before the
    request. So is a managed object type that is not one name (a `;` is no part
    of one), is `svcacct` or `teammember`, or cannot be the name of a folder (the command failed the type
    with a request refused by the library). What is not a list of searches for
    one type is one finding, and the other types are pulled (the command failed
    the whole run). `overrides` that are not an object are refused (the command
    ignored a number and merged a list or a text by position).
  - A second search of a type that has the same file name (also in another case,
    which a file system that ignores case takes for one file) is a `collision`
    and writes no file (the command wrote the later one over the earlier one). So
    is a later search that found an object that an earlier search of its type
    found, so that the pull writes one file for an object (the command wrote one
    for each search and pushed the object once for each).
  - A pull writes no file for an object that holds a secret in the clear. A property whose name holds a secret (`password`,
    `secret`, `clientSecret`, `apiKey`, `token` and the other names that the
    library takes for secrets, in any case and with or without `_` and `-`), at
    any depth, has to be absent, `null`, empty or exactly one placeholder
    `${NAME}`, and no property can hold an encrypted value (`$crypto`), wherever
    it stands, also in a list. Such an object is a `refused` finding that names
    the place and never the value. An override with a placeholder, such as
    `"password": "${NAME}"`, is how such a property is written, and the push
    fills it. The rule is
    [secrets are never in a file set in the clear](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md).
  - A pull writes no file for an object whose `_id` a push would refuse (a slash,
    `..` or `${`, for example): it is a `refused` finding (the command wrote it).
  - The pull gives a file set and findings; it owns no folder, so a caller that
    cleans owned folders removes nothing.
  - A push reads only the `.json` files that lie directly in the folder of a type.
    Other files and folders are ignored (the command failed for each). A `.json`
    file directly in `service-objects` is an error, and so is a folder whose name
    is not the name of a managed object type (it holds a `;`, for example).
  - A push takes the `_id` of a file, as the command did, and refuses one that is
    not one name that a request path can hold (a slash, `?`, `#`, `%`, a control
    character, a blank at either end, a leading `;`), one that holds `${` (both
    once its placeholders are filled), a file without `_id`, and the later of two files of
    one folder with one `_id`. The command sent these to the request functions of
    the library, which refuse some of them; it wrote a file without `_id` under
    the id `undefined`.
  - A push writes the types in ordinal order and the objects of a type in the order
    of their `_id` (the command wrote them in the order of the folders and files).
  - A push refuses an object that names an ESV that the tenant does not hold
    (`&{esv.<name>}` with no default), as every other push of a file set does,
    unless the state option that allows unresolved ESV placeholders is on.
  - The value of a placeholder inside a string of a file is read by the rule of
    the imports (see the entry about values inside a string above), where the
    command filled it into the JSON text of the file without escaping, so it can
    no longer add or replace a property of an object.
  - A push gives one `PushOutcome` for each file, `<managed object type>/<_id>`,
    or the path of a file that could not be used. A file set without the folder
    `service-objects` is one outcome with an error (the command failed too), and a
    folder of a type that cannot be listed is one outcome, the others are pushed.
  - What a push writes is what the command wrote: the object without `_rev` and
    without the `_refProperties` of the object itself (the `_refProperties` of the
    objects that it refers to stay).

- New in 5.x: `frodo.app.pullApplicationsConfig` (the applications as a file
  set, one folder for each application, Cloud and ForgeOps).
  It carries the logic that the config-manager pull of applications of frodo-cli
  had, with the folder layout of that command,
  `realms/<realm>/applications/<name>/`, and, for what applications share,
  `scripts` and `realm-config/saml/COT`. It takes an optional realm and an
  optional `select`, the `id` or the `name` of one application. What it does:
  - The secret of a confidential OAuth2 client is the variable
    `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET`, and a key set with private key
    material the variable `APP_<REALM>_<CLIENT ID>_JWKSET`. A realm of letters
    and digits and a client id of letters, digits and hyphens are written in
    upper case with each hyphen as an underscore; any other, and a variable
    longer than 100 characters, ends with a checksum of the exact realm and
    client id. Two applications of a realm whose names differ only in case, or
    whose client ids do, get no variable: the client that would need one is not
    written, and a finding says so.
  - The secrets of a connector are references to ESVs, and those of a SAML2
    provider are variables, named as the pulls of the connector definitions and
    of the SAML2 providers name them. A push needs those ESVs and those values.
  - A password that an OAuth2 client holds, also in
    `coreOAuth2ClientConfig`, is not written.
  - A `${` in a mapping or in a circle of trust is written escaped and comes back
    as typed.
  - A script that is referenced is pulled whatever its language (the command
    skipped a Groovy script with a warning). The scripts and the circles of
    trust are named over every one of the realm, as their own pulls name them:
    one whose file would be that of another is not written and is a finding.
  - A name that does not fit in a file name is shortened and ends with a checksum
    of the complete name (the command cut it). A name that is `.` or `..` is
    refused (the command wrote a folder `_`).
  - Applications are taken in the ordinal order of their names, which decides
    which of two names that are one folder keeps it (the command ordered by the
    locale). The later one is a `collision`, and the folder is owned for neither.
  - An object that is not the one the record names (another client id, entity id
    or connector id) is not written, and a record that holds an id that a request
    cannot have, or is not plain data, is refused and its objects are not read.
    Of a mapping of the `sync` configuration and a mapping configuration with one
    name the first is written and a finding says so.
  - What cannot be read, or does not exist, is a finding and the rest is pulled
    (the command failed the application after it wrote what it could). The set
    owns the folder of an application only when everything that the record names
    is in it, and the folder `realms/<realm>/applications` of a realm only when
    every application of the realm was pulled completely, so that a caller that
    cleans owned folders removes nothing that was not read.
  - The requests, in order, for each realm: the list of the applications; for
    each application that is read, its record again and the reads of
    `readApplicationReferences`, then the objects that it owns (the client, each
    provider and its metadata, every connector definition once for the pull, the
    mappings once for the pull) and, once for the realm, the list of the scripts
    and the list of the circles of trust if the application uses one. A `select`
    reads the list too, and only the selected application after it, so that
    folders and variables are decided as in a pull of all applications.

- New in 5.x: `frodo.cloud.secret.pullSecretsConfig`, `pushSecretsConfig` and
  `findSecretsConfigVersionsToPrune` (the ESV secrets, Cloud only). The types
  `SecretsPushOutcome` and `SecretsPrunePlan` are exported as types.
  They carry the logic that the config-manager commands of frodo-cli had for the
  secrets, with the files that the commands wrote, `esvs/secrets/<id>.json`, and
  the placeholders `${ESV_<ID>_<n>}` and `${ESV_<ID>}`. A file never holds a
  value. The functions differ from the commands in these ways, so a command line
  that moves to them changes with them:
  - The versions of a file are numbered from the oldest (`1`) to the newest, the
    destroyed ones left out, and the version that the tenant has active comes
    last. A push writes them in the order of their numbers. The values that a
    caller holds under the names `ESV_<ID>_<n>` have to be matched to the numbers
    that a new pull gives. When the tenant names no active version among them, the
    newest one that is not disabled comes last and the pull gives a `notice`
    finding.
  - A secret that has no version that can be written is a finding, and so is one
    whose placeholder is not made of capital letters, digits and underscores, one
    that shares a placeholder with another secret, and one that has a member of the
    wrong type. An id that is not one name (a path separator, `.`, `..`, `${`, a
    control character) is a finding and no request is sent for it. The file name of
    a long id is cut and ends with a checksum of the whole id, and a push never
    reads a name.
  - A pull writes every `${` as `\${`, so that a push reads it as text and fills
    only the names that a person wrote there.
  - A push refuses a file before any request for it when it holds neither
    `valueBase64` nor `versions`, an empty value, an empty list of versions, a
    version without a number of its own or with the number of another,
    `useInPlaceholders` that is not true or false, or an `_id`, a `description` or
    an `encoding` that is not a text. The command did some of these after it had
    sent requests.
  - A push refuses, as a pull gives no file for them, an `_id` whose placeholder is
    not made of capital letters, digits and underscores, and the later of two
    files whose ids make one placeholder, also when only one of the two is
    selected. A secret that the tenant does not hold is not created when another
    secret of the tenant has its placeholder.
  - A write that fails partway through a secret with several versions leaves what
    was written: a version of the file that is not its last one, which can be one
    that was disabled when the file was pulled, can be the active version until a
    push succeeds (the command wrote in the same order). The outcome of the secret
    says that it was partly written; pushing again ends with the last version. A
    request that got no answer may have been carried out all the same.
  - A push reads only the `.json` files of the folder (`*.JSON` is not read).
  - Both take an optional `select`, `{ id }`. A selected push uses the file that
    holds that `_id`, whatever it is called (the command chose the file
    `<id>.json`), and a selection that no file holds is one outcome with an error.
  - A push reads the list of the secrets only when there is a file that can be
    written. A secret that the list does not hold, while the list is cut or holds
    an entry that cannot be read, is not written (the command tried to create it).
  - Before a secret is created, its description is checked for the ESVs that it
    names, as every push of a file set checks an object. Its values are not
    checked. The state option that allows unresolved ESV placeholders lifts the
    refusal.
  - The value of a placeholder inside a string of a file is read by the rule of
    the imports (see the entry about values inside a string above), so a
    multi-line value works, given with its line breaks or as JSON writes it
    (`line1\nline2`).
  - A push gives one `SecretsPushOutcome` for each file, with `created`,
    `versions` (the number of each new version and whether it was the newest one
    already) and `changed`, so that a caller can say what was done. A failed write
    keeps no request and nothing that the tenant answered to it.
  - A push still does not send the `status` of a version, does not change the
    description or the flags of a secret that the tenant holds, and writes every
    version of a file with several versions again on every push.
  - A push takes an optional `prune`, as the command's option to prune did: the
    old versions of a secret that the tenant holds are deleted before its versions
    are written, all but the active one, the loaded one, the disabled ones and the
    destroyed ones. The command also deleted a loaded version that was not the
    active one: the push keeps it, so a second prune after the secret was applied
    deletes it. A file that cannot be used deletes nothing. Unlike the command, the push
    deletes nothing for a secret whose versions cannot all be read, whose read
    names no active version that is one of them, or whose answers do not say which
    version is loaded: the read has to name it as `loadedVersion`, or answer an
    empty `loadedVersion` with `loaded` false (a secret that is not loaded), or
    the entry of a version has to say `loaded` true. A `loadedVersion` of any
    other shape deletes nothing.
    `findSecretsConfigVersionsToPrune` lists what that would delete.
  - A push with `prune` deletes versions of the secret that the filled `_id`
    names, so where a placeholder makes the id, the environment decides whose
    versions are pruned.

- New in 5.x: `frodo.app.pushApplicationsConfig` (the push of the folders that
  `pullApplicationsConfig` writes). It carries the logic that the
  config-manager push of applications of frodo-cli had. It takes an optional
  realm, an optional `select` (the `name` of one application, or the `id` of an
  application of the tenant) and an optional order of the realms (`realm-name`,
  or `folder-name`, the order of the command). What it does:
  - Everything that one application needs is read and checked before anything
    of it is written: its files, the shared scripts and circles of trust, and
    the ESVs that its record and objects name. A file that cannot be used, a
    placeholder without a value and an ESV that the tenant does not hold leave
    the whole application as it was (the command could fail part way). The
    text of a script is checked when the script is written.
  - A file that names another object than its record (another client id, entity
    id, connector or mapping) refuses the application. A provider that both ids
    of the record name needs `saml/idp.json` only (the command asked for
    `saml/sp.json` too).
  - Of two folders whose records have one name the later one is refused.
  - The secret of a client is taken from `userpassword` of its file and sent as
    `coreOAuth2ClientConfig.userpassword`, the member that holds the secret of
    an OAuth2 client; a file with two different secrets is refused. Without a
    secret the member is sent as `null`, on which Cloud keeps the stored one. A
    client
    attribute that the server refuses as invalid is left out and the client is
    sent again, as `importOAuth2Client` does, but never without its secret.
  - Only a text that is not empty counts as the secret of a client, in the
    plain shape or the writable one. A client that needs a secret and has none
    in its file refuses its application, and nothing is written for it (the
    message says why and names the variable that a pull writes): the write
    replaces the client, and the secret that the tenant holds may not survive
    it. A public client needs none, and neither does a client that
    authenticates with `none`, `private_key_jwt`, `tls_client_auth` or
    `self_signed_tls_client_auth` and signs and encrypts no token with its
    secret (`HS256` and its like, `dir`, `A128KW` and its like). A
    `private_key_jwt` client whose `tokenEndpointAuthSigningAlgorithm` is
    `HS256` or its like can only sign its assertion with its secret, and needs
    it. What decides
    is what the client is once its file is written: what the file states, else
    what the agent group that the file names holds, else what the client of the
    tenant inherits. A value that the client of the tenant has of its own is
    not kept by a file that leaves it out. What cannot be told, also because a
    group or a client cannot be read, counts as needing the secret, so a new
    client of a tenant that states neither its type nor a method is refused.
  - A mapping of the `sync` configuration is put into that configuration
    without writing its other entries anew.
  - Placeholders are filled as every push of a file set fills them: a value
    that stands in a string of a file is the content of that string, and a
    `${` that a pull escaped is text again.
  - Each script, connector, mapping, provider and circle of trust is written by
    the push of its type, with the checks of that push.

- **Changed in the 5.0.0 prereleases, breaking for their files: the variables
  of client secrets and of key sets are named after the realm and the id, never
  after the name of an application.** A private key set is
  `APP_<REALM>_<ID>_JWKSET` in every file set that has one: OAuth2 clients,
  applications, agents, AI agents, trusted JWT issuers, software publishers and
  CIMD profiles, where `<ID>` is the id of the object (of the client, for an
  application). The secret of a client is `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET`,
  the same from `pullApplicationsConfig` and from `pullOAuth2ClientsConfig`.
  Before:
  - The key sets of agents, AI agents, trusted JWT issuers, software publishers
    and CIMD profiles, and of the OAuth2 clients that the pull of frodo-cli
    wrote, were `<ID>_JWKSET`, without a realm, so that one id of two realms got
    one variable.
  - `pullApplicationsConfig` wrote `APP_<REALM>_<NAME>_CLIENT_SECRET` and
    `APP_<REALM>_<NAME>_JWKSET` with the name of the application, so that an
    application and another client whose id is that name got one variable, and
    one of the two could get the secret of the other.

  A file that was pulled before is pushed with the names that it holds until it
  is pulled again; then set the variables that the new files name. A realm of
  letters and digits and an id of letters, digits and hyphens stay readable (a
  hyphen is `_`); any other ends with a checksum of the exact realm and id, so
  that `zion-issuer` and `zion_issuer` no longer share a variable. The variables
  of the other secrets keep their names, which hold the realm already.
  `frodo.utils.secrets.replaceKeySets`, which is not told a realm, still names
  `<ID>_JWKSET` unless the caller names the variable.

- <a name="update-access-token"></a>**`updateAccessToken` is the name of a secret.** It holds the registration
  access token of an OAuth2 client that registered itself. It is treated as the
  other member names that hold a secret are (in any case, with or without `_`
  and `-`): the file of a client, of its own or of an application, has a
  variable in its place when the tenant answers a value, which a push needs, and
  the value is hidden in the answers to a failed request, in the results of the
  MCP tools and in recordings.

- New in 5.x: `frodo.oauth2oidc.client.pullOAuth2ClientsConfig` and
  `pushOAuth2ClientsConfig` (the OAuth2 clients as a file set, one file for
  each client, `realms/<realm>/realm-config/agents/OAuth2Client/<id>.json`; the
  type `oauth-clients` of `frodo.config.getSupportedConfigTypes()`), and
  `readOAuth2ClientPages` (the list of the clients of a realm, page by page).
  A realm can have more clients than can be held, so the pull gives pages:
  read it with `for await`, and write the file set of each page as it arrives.
  No page owns a folder; a page names in `completedFolders` the folders of
  which every client was read; a folder with a client that could not be read is
  not one of them. A page of a list that cannot be read throws a
  `PaginationError` with `realm` and `lastGoodCookie`, which resume the pull. The pull and the push carry the logic that the
  config-manager pull and push of the OAuth2 clients of frodo-cli had, with
  the same files but for what follows:
  - The list of the clients is read with `_pageSize=100` and resource version
    2.0 (1.0 when the first page is answered with 404), where the command read
    the whole list with one request. The push reads the files 100 at a time.
  - The secret of a confidential client is not written: its file holds
    `"userpassword": "${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}"`, the variable
    that the applications give the same client.
    A push needs that variable for every such client. A client that uses no
    secret gets no `userpassword` (see below). A `userpassword` that an
    override gives as one placeholder stays. A key set with private key
    material gets the variable `${APP_<REALM>_<CLIENT ID>_JWKSET}` (the command
    wrote `${<ID>_JWKSET}`), and any other secret gets a variable
    `${OAUTH_CLIENTS_...}`.
  - A push sends the secret as `coreOAuth2ClientConfig.userpassword` (the
    command sent a top-level `userpassword` as it stood), or `null` there for a
    file without one, on which Cloud keeps the stored secret (prereleases up to
    -100 left the member out), and writes with
    `updateOAuth2Client`, which leaves out the attributes that a tenant refuses
    and sends the client once more (the command wrote with the agent import).
  - A push **refuses a client that needs its secret and has none in its file**,
    and writes nothing for it, because the write replaces the client. A file
    that a command pulled without an override for the secret is such a file:
    pull it again, or add
    `"userpassword": "${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}"` to it. A public
    client needs none, and neither does a client that authenticates with `none`,
    `private_key_jwt`, `tls_client_auth` or `self_signed_tls_client_auth` and
    signs and encrypts no token with its secret.
  - A push writes no empty secret: a placeholder at a member that holds a
    secret whose value is empty fails its file. `pushApplicationsConfig` does
    the same for the client of an application (it sent an empty key set before).

- **Changed in the 5.0.0 prereleases: the file of a confidential client that
  uses no secret has no `userpassword`,** from `pullOAuth2ClientsConfig` and
  from `pullApplicationsConfig`, so that a pull and then a push need no variable
  for it. Such a client authenticates with `private_key_jwt`, `tls_client_auth`
  or `self_signed_tls_client_auth` and signs and encrypts no token with its
  secret. A confidential client with `none` keeps the variable. For a client
  that names an agent group the pulls read the agent groups of its realm.
  - A file that an earlier prerelease pulled still names the variable, and a
    push still needs it: pull again, or delete the line.
  - AM applies the method to the requests of OpenID Connect with the `openid`
    scope only, so such a client may also use a secret for other requests. A
    push keeps the stored one and creates a new client without: to give it one,
    add `"userpassword": "${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}"` to its file
    and set the variable.
  - A push now refuses two kinds of file without a secret that it used to
    write: of a `private_key_jwt` client whose
    `tokenEndpointAuthSigningAlgorithm` is `HS256` or its like, and of a client
    with an ESV reference as a signing or encryption algorithm.

- **Changed in the 5.0.0 prereleases: a confidential client whose secret a
  secret label supplies needs none in its file.** Such a client has a Secret
  Label Identifier, authenticates with `client_secret_basic` or
  `client_secret_post` and signs and encrypts nothing with its secret. The pulls
  write no `userpassword` for it and the pushes send `null` there, where
  prereleases up to -101 wrote a variable and refused the client without a
  value. The secret mapping of the realm supplies the secret under the label
  `am.applications.oauth2.client.<identifier>.secret`.
  - The label supplies the secret to authenticate only. A client that signs or
    encrypts with its secret (`HS256` and its like, `dir`, `A128KW` and its
    like), or authenticates with `client_secret_jwt`, keeps the variable.
  - When no secret store of the realm maps the label, the pull has a `notice`
    finding and the push an outcome with `notices` (a new optional member of
    `PushOutcome`, which a caller prints). The platform then takes the password
    that the tenant holds for the client, and a new client has none. Global
    secret stores are not read.
  - A file that holds the variable is pushed as before, with its value.

- **Changed in the 5.0.0 prereleases: a pull writes no variable for a value that
  a mapped secret label supplies.** This holds for the `secretKey` of a CAPTCHA
  node, the `password` of the OTP Email and OTP SMS Sender nodes, the
  `hmacSigningKey` of the persistent cookie nodes (`pullJourneys`) and the
  password of basic authentication of a remote SAML2 provider
  (`pullSaml2ProvidersConfig` and the pull of the applications), when the object
  has a Secret Label Identifier and a secret store of the realm maps the label
  that AM makes of it. The file then holds no such member, a push sends nothing
  there, and a realm that is pushed to has to map the label too. When the label
  is not mapped, or the mappings cannot be read, the variable is written as
  before, and so it is for a hosted SAML2 provider. A file that holds the
  variable is pushed as before, with its value.

- **Changed in the 5.0.0 prereleases: a secret mapping that the tenant refuses
  is reported, and a full import imports the secret stores last.**
  `frodo.secretStore.importSecretStores` tries every mapping, and a store with a
  refused mapping is one error that holds an error for each, with its secret
  label. Without a result callback it now throws after everything was tried,
  where it left the store out of its result and said nothing.
  `frodo.config.importFullConfiguration` reports those errors to its callback
  and goes on with the other stores (it dropped them before), and imports the
  secret stores and mappings after every other object, because a tenant refuses
  the mapping of a secret label of an OAuth2 client until a client names it.

- <a name="client-without-password"></a>`frodo.oauth2oidc.client.updateOAuth2Client`, and the imports and pushes that
  write a client with it, no longer send a client again without its
  `userpassword` when the server does not list it among the attributes that it
  takes: the write fails and says so. The same holds for a client that holds no
  secret and has a Secret Label Identifier, on a server that does not list
  `secretLabelIdentifier`: it would be written with neither.

- <a name="application-script-references"></a>`frodo.app.readApplicationReferences`, `readApplicationReferencesByName`,
  `validateApplication`, `validateApplicationByName`, `validateApplications`
  and the pull of the applications no longer send a request for the id of a
  script that is not one name (it holds `/`, `..`, `${` or a control
  character). It is reported as a reference that cannot be read.

- <a name="built-in-idm-entities"></a>**A delete of a whole type, or of all configuration, leaves the built-in
  entities of IDM.** `frodo.idm.config.deleteConfigEntities`,
  `frodo.idm.config.deleteConfigEntitiesByType` and
  `frodo.email.template.deleteEmailTemplates` (and the MCP capabilities of
  those names) used to delete every entity that the tenant listed. They now
  leave the built-in ones: they are not deleted, not returned and not passed to
  a result callback. To delete them too, pass `includeBuiltIns`, which is the
  new last argument (only the value `true` counts):
  `deleteConfigEntities(resultCallback, true)`,
  `deleteConfigEntitiesByType(type, resultCallback, true)`,
  `deleteEmailTemplates(true)`, or `includeBuiltIns: true` in the named
  arguments of the capability. A delete of one entity by its name
  (`deleteConfigEntity`, `deleteEmailTemplate`) is not changed. The one rule of
  what is built in is the new function
  `frodo.idm.config.isBuiltInConfigEntity(entity)`:
  - an endpoint whose script is a file on the server (it holds a `file`), an
    endpoint whose `context` starts with `util`, and `endpoint/linkedView`;
  - and in an environment with Identity Governance, which the login finds
    out (no request is sent for it): the endpoints `iga-api`, `igaapi` and
    `igaScheduleHandler`; the schedules `CheckCampaignCreateJob`,
    `CheckDecisionExpirationDates`, `CheckDecisionRemediationDates`,
    `CheckEscalationNotificationDates`, `CheckExpirationNotificationDates`,
    `CheckReminderNotificationDates`, `CheckRequestEscalation`,
    `CheckRequestExpiration`, `CheckRequestReminder` and `RefreshAllItems`; and
    the email templates `certificationAssigned`, `certificationEscalated`,
    `certificationExpired`, `certificationReassigned`, `certificationReminder`,
    `delegationAssigned`, `delegationRemoved`, `requestAssigned`,
    `requestEscalated`, `requestExpired`, `requestReassigned`,
    `requestReminder`, `violationAssigned`, `violationEscalated`,
    `violationExpired`, `violationReassigned` and `violationReminder`.

  Where it is not known whether there is Identity Governance, these are left as
  well: on a PingOne Advanced Identity Cloud environment without a login that
  found it out, and where the deployment type is not known. A ForgeOps or
  classic deployment has none, so entities with these names are deleted there
  like any other. `isBuiltInConfigEntity` answers the same way.

  The list of all configuration does not hold the `file` or the `context` of an
  endpoint, so `deleteConfigEntities` reads the endpoints, one request more,
  when the list holds one and `includeBuiltIns` is not `true`. If they cannot be
  read, nothing is deleted and the call fails; a listed endpoint that is not
  among them counts as one that failed, and without a result callback every
  other entity is still deleted before the call fails and names it.

- <a name="pull-governance-endpoints"></a>**The pull of the custom endpoints skips the endpoints of Identity
  Governance.** In an environment that is known to have Identity Governance,
  `frodo.idm.config.pullEndpointsConfig` reports `endpoint/iga-api`,
  `endpoint/igaapi` and `endpoint/igaScheduleHandler` as `not-of-type` findings
  and writes no files for them, as it already did for the other built-in
  endpoints. It still owns the folder `endpoints`, so a caller that cleans owned
  folders removes the files that an earlier pull wrote for these three. The
  pulls of the schedules and of the email templates still write the built-in
  ones, and no push is changed.

- <a name="bulk-delete-ids"></a>**A bulk delete refuses a listed id that holds a `?` or a `;`.**
  `frodo.idm.config.deleteConfigEntities`, `deleteConfigEntitiesByType`,
  `frodo.email.template.deleteEmailTemplates`,
  `frodo.authn.journey.deleteJourneys` and
  `frodo.authn.node.removeOrphanedNodes` sent such an id as it was listed, and
  `a?b` addresses `a`. An id (for a node also its node type) that holds a `?` or
  a `;`, is not a text, or is empty or blank is now one failed item, and no
  request is sent for it. It is reported as a failed delete of that function is:
  for `deleteJourneys` in the status of that journey (under
  `(not text, entry <position in the list>)` for an id that is not a text), for
  the others through the result callback or the error. A delete of one object by
  an id that the caller gives is not changed. A hole in the list that is given
  to `removeOrphanedNodes` is skipped, and another entry that is not a node is a
  failed node (the call used to end with a `TypeError`).

- <a name="delete-by-id"></a>**A delete by id addresses the object with that id, or sends nothing.** The
  delete functions put the id into the path of the request as it was, so a server
  read `a%41` as `aA`, `a/b` as a path below `a`, and `a?b` or `a;b` as `a`. A
  `%` is now sent as `%25`, and a `/` as `%2F`, which the request path guard
  refuses on the routes that take no slash inside a name. An id that holds a `?`
  or a `;`, or is not well formed text, is refused by a delete by id, and by the
  activation of a certificate, which a forced delete makes: the call fails, or
  the item of a bulk delete fails, with no request. The reads by id that a delete
  makes, for example of a journey, a node or a certificate, send `%` and `/` the
  same way, also when a caller makes them, and send a `?` and a `;` as before.
  The id of an IDM configuration entity keeps its slashes. Every other id is sent
  as before. Pass an id as it is, not encoded.

- <a name="service-descendent-ids"></a>**A next descendent of a service with an empty or blank id or type is not
  sent.** `frodo.service.deleteServiceNextDescendent`,
  `deleteServiceNextDescendents`, `deleteFullService` and `deleteFullServices`
  sent such a delete to the path of the collection. It is now refused, as is an
  id or a type that is not a text, with no request: it is one descendent that
  could not be deleted, and its service is not deleted.

- <a name="delete-telemetry-id"></a>**`frodo.cloud.telemetry.deleteTelemetry` refuses an empty exporter id.**
  `deleteTelemetry('')` deleted every exporter. An exporter id that is given and
  is empty, or is not a text, is now an error and no request is made; leave the
  id out (or pass `null`) to delete every exporter.

- <a name="redacted-server-answers"></a>**What the library says of the answer to a failed request shows `<redacted>`
  at members that hold a secret.** This covers the `Detail:` and the other lines
  of `FrodoError.getCombinedMessage`, the fields `httpMessage`, `httpDetail`,
  `httpErrorText`, `httpErrorReason` and `httpDescription`, `toJSON` and
  `util.inspect` of an error, the default error handler, the debug and progress
  messages that quote an answer, the lines of `curlirize` and
  `frodo.utils.getPrintableResponseData`. The names are those that the curl
  output hides in a request and those that the pulls take for secrets, `key`
  included, in members, in a JSON text inside a string and where a message quotes
  such a member as JSON writes it. A member that holds nothing is shown as it is,
  and so are names that are not among these, such as `keyName`, `tokenEndpoint`
  and `privateKeyId`. As in the pulls, a member called `key` is taken for a
  secret wherever it stands, also where it names something, such as the `key` of
  a name and value pair. What is nested deeper than 64 levels is written
  as `[Truncated]`. An answer that holds itself, or more than a million objects,
  lists and empty places of lists, is written as `<not printed>`: the answers of
  a server are not like that, only an error that code built. Code that reads one
  of these fields finds these texts in the
  place of the values. A `FrodoError` that wraps a request error that the library
  did not make also leaves out the values of its request that the answer repeats.
  `error.response.data` and the requests are not changed, and with
  `setCurlirizeSecrets` the lines of `curlirize` show the answer as it came.

- <a name="export-readable-services"></a>**A full export keeps the services that it can read.** When
  `frodo.config.exportFullConfiguration` has a result callback and a service of
  a realm cannot be read, only that service is left out and reported. Before,
  every service of the realm was left out.

- <a name="saml-before-circles-of-trust"></a>**A full import writes the SAML2 providers before the circles of trust.**
  `frodo.config.importFullConfiguration` imported the circles first and left
  every member out that the realm did not hold yet, so a realm without the
  providers got circles without members.

- <a name="idm-entity-part-placeholders"></a>**The import and the removal of one part of an IDM config entity no longer
  fill `${NAME}` into what the tenant holds.**
  `frodo.idm.config.importSubConfigEntity` fills only the object that is passed
  in, and `removeSubConfigEntity` fills nothing: every other part is written
  back as the tenant holds it. Before, a literal `${NAME}` of the tenant was
  filled with a value of the state, and a value of the state that equals a bare
  `true` or a number made the call fail. `removeSubConfigEntity` takes the name
  as the tenant holds it, not a `${NAME}`.

- <a name="json-string-placeholders"></a>**The value of a placeholder inside a JSON string follows one rule on every
  import path and in every push.** `frodo.utils.readJsonFile`,
  `frodo.utils.unSubstituteEnvParams` (on a JSON text),
  `frodo.idm.config.importConfigEntities`, `importSubConfigEntity` and the
  pushes of file sets (see above): a value that is the content of a JSON
  string is read as escaped, as before (`ab\"cd` or `line1\nline2` from an env
  file). Every other value is now taken as it is (`ab"cd`, a line break,
  `C:\zion`): before, it failed the import, changed the value or added a
  member. A backslash that is to stay one has to be written twice where the
  value reads as escaped (`C:\\temp`). `unSubstituteEnvParams` and the two
  imports also no longer read a filled value again for another name.

- <a name="read-json-file"></a>**`frodo.utils.readJsonFile` reads placeholders as a push of a file set
  does.** A placeholder without quotes takes a value that is one JSON value,
  where a value stands, and a member name cannot hold a placeholder: the file is
  refused. Before, `${NAME}` with the value `1, "b": 2` added a member, and a
  value could name one. To migrate, put the quotes around the placeholder, or
  give one JSON value.

- <a name="export-placeholder-values"></a>**An export looks for the text that a value of the state stands for, by the
  same rule.** `frodo.idm.config.exportConfigEntity`, `exportConfigEntities`,
  `readSubConfigEntity` and `frodo.utils.substituteEnvParams` (on a JSON text)
  put `${NAME}` in the place of a value with a quote, a backslash or a line
  break too, and take a longer value before a shorter one that it holds, so what
  was exported comes back as it was. A value that is read as escaped and that a
  text holds as it is written (`C:\temp`) is left there, with a warning that
  names the variable. The exports of configuration entities look at strings and
  member names only, so a number or a boolean that equals a value stays (before,
  the export failed for it). `substituteEnvParams` looks outside strings as
  before.

- <a name="saml-entity-id"></a>**A remote SAML2 provider whose metadata names another entity id is
  refused.** The server creates the provider of the metadata, so
  `createSaml2Provider`, `importSaml2Provider`, `importSaml2Providers`,
  `pushSaml2ProvidersConfig` and the imports that use them (applications,
  journeys, full import) now write nothing for such a provider and report it.
  Before, the other provider was created. To migrate, make `entityId` and the
  `entityID` of the metadata the same.

- <a name="library-script-references"></a>**`require( 'x' )` with blanks is a library script reference everywhere.**
  Pulls, journey and script exports with their dependencies, and
  `frodo.script.getLibraryScriptNames` now read it, so such a library script is
  included. As for `require('x')`, a reference to a library script that the
  tenant does not hold fails the export that needs it.

- <a name="legacy-mapping-writes"></a>**Legacy mapping writes keep what the tenant stores, and write no derived
  member.** `updateMapping`, `createMapping`, the mapping imports,
  `updateSyncMappings` and `deleteMappings` of `frodo.idm.mapping` write every
  entry of the `sync` configuration that the call is not about as it was read,
  in its place, and keep its other properties. The mappings that a call or
  `pushConnectorMappingsConfig` writes (with or without `replaceAll`) go without
  their `_id` (`sync/<name>`) and their `syncAfter`: the library derives the two
  when it reads a mapping, and the order of the entries is the order of the
  mappings. Before, they were stored in the tenant, and a delete dropped null
  entries. A `syncAfter` that the tenant stored on an entry that is written is
  gone with it. `deleteMappings` of every mapping writes nothing where there is
  no `sync` configuration. The mapping that `updateMapping`, `createMapping` and
  the mapping imports return for a legacy mapping is the entry as the tenant
  answers it, with its `_id`: it has no `syncAfter` of the library's any more.

- <a name="folder-spelling"></a>**A file-set push reports a folder that is spelled otherwise.** When a
  folder that a push reads is not there, but a folder is there whose name a file
  system that ignores case or Unicode form takes for it (`esvs/Variables` for
  `esvs/variables`, `Steps` for `steps`), the push now fails for it and names
  both. Before, the files were left out without a word. Rename the folder. The
  first folder of a path cannot be looked up through a reader.

- <a name="token-signing-algorithm"></a>**A token is signed with the algorithm of its key, and the key types are
  wider.** The service account login, the Amster login and
  `frodo.utils.jose.createSignedJwtToken` signed with RS256 whatever the key.
  An RSA key still does, also one that names another `alg`, and its tokens are
  the same as before. An EC key now signs with ES256, ES384 or ES512 by its
  curve, an Ed25519 key with EdDSA and an ML-DSA key (`kty` `AKP`, which takes
  Node.js 24.7 or 26) with the algorithm it names; before, such a key failed.
  Whether a server accepts it is the server's matter. For the login of a service
  account PingOne Advanced Identity Cloud accepts RSA (RS256) and EC P-256
  (ES256) keys. It does **not** accept ML-DSA keys (checked December 2026): it
  creates the service account and then rejects the login, which fails with the
  code `SIGNING_ALGORITHM_NOT_ACCEPTED`. A key that cannot sign a token fails
  with `Unsupported key for signing a token`.
  The type of a private key is now `JwkPrivate` (`JwkRsa`, `JwkEc`, `JwkOkp` or
  `JwkAkp`), in `state.setServiceAccountJwk` and `getServiceAccountJwk`, the
  `serviceAccountJwk` of `StateInterface` (which `state.getState()` returns), the
  `saJwk` and `jwk` parameters and results of `frodo.admin`, `frodo.conn` and
  `frodo.cloud.serviceAccount`, and `createSignedJwtToken`;
  `verifySignedJwtToken` takes a `JwkPublic`. A TypeScript program that reads a
  member of an RSA key (`n`, `e`) from such a value narrows it first
  (`state.getServiceAccountJwk() as JwkRsa`). `getJwkRsaPublic` keeps its name,
  takes every private key and returns a `JwkPublic` (for an RSA key the same
  members as before; `as JwkRsaPublic` to read them). `createJwkRsa` still
  creates RSA keys.

- **Post-quantum TLS can be required; nothing changes unless it is.**
  `state.setRequirePqc(true)` or `FRODO_REQUIRE_PQC` makes the connections of
  the process offer TLS 1.3 with the key exchange group X25519MLKEM768 only, and
  refuses a connection that checks no certificate, plain HTTP to another
  computer or through a proxy, and a runtime without the group. Every request of
  the library is held to it. A connection that the library does not make is held
  to it when it is new and made on the same thread: one that was opened before
  and is kept open, a worker thread and a child process are not reached, so set
  it before the first connection (for another process: the environment variable
  where it loads the library, else an `OPENSSL_CONF` file). An `http:` proxy
  can still be used; its own user name and password go to it unencrypted.
  `frodo.info.getTlsInfo()` says what a connection negotiates. The `engines` of
  the package stay at Node.js 22.12: the requirement takes OpenSSL 3.5, which is
  Node.js 22.20 or later, 24.5 or later, or 26. An older runtime offers no
  post-quantum group at all, with or without the requirement; with it, every
  connection fails with `PQC_RUNTIME_UNSUPPORTED`.
  A TypeScript program that implements the exported types itself adds the new
  members: `setRequirePqc` and `getRequirePqc` of `State`, and `getTlsInfo` of
  `frodo.info`.

- <a name="request-type-forms"></a>**Request types are exported and imported with their request forms, and a
  request form is found again by its name.** A call of the `export` and `import`
  functions of `frodo.cloud.iga.requestType` without options now includes the
  request forms of the types (`requestForm` in the export data); a call with
  options includes them only with `deps: true`. The tenant gives a new request
  form an id of its own, so `importRequestForms` writes a form of the file to
  the form with its id or, when there is none, to a form of the same name: one
  that is assigned to one of the same objects, else one of the same type that
  names the same request type in its categories, else one of the same type and
  categories that is assigned to nothing. It creates a form when there is none,
  and fails for a form when there are several. An import of one request type
  (by id or name) assigns its forms only to that type. With force
  update off, `updateRequestForm` and `updateRequestType` return `null` when the
  tenant holds the same object already, and the imports leave such objects out
  of what they return. The return types of the two functions say `| null`.

- **`frodo.authn.journey.pullJourneys` and `pushJourneys` are not experimental
  from 5.0.0.** Their documentation, and that of the module functions behind
  them, no longer carries `@experimental`: the dependencies that they follow and
  the files that they write are bound by the rules about compatibility like
  those of any other function. The entries of this guide that call them
  experimental were written while they were. Signatures and behaviour are
  unchanged.

- <a name="environment-header-overrides"></a>**A connection profile no longer saves header overrides that an environment
  variable gave.** `saveConnectionProfile`, which a login from a saved profile
  also runs, stored what `FRODO_AUTHENTICATION_HEADER_OVERRIDES` and
  `FRODO_CONFIGURATION_HEADER_OVERRIDES` held, so that a variable set for one run
  was sent by every later one, and could not be taken out of the profile again.
  It saves only what was set on the state, by a caller or from the profile; the
  variables still apply to the requests of the process that has them. A profile
  that holds such a header keeps it: remove it with
  `saveConnectionProfile(host, { removeHeaderOverrides: ['configuration'] })` (or
  `'authentication'`). A caller that relied on a variable being saved sets the
  overrides on the state instead.

- <a name="header-overrides-per-host"></a>**The header overrides of a connection profile apply to its host only.** A
  second profile that was loaded into one state merged its headers over those
  of the first. The headers of a loaded profile now take the place of those of
  the one before, and are neither sent nor saved when the state names another
  host. Headers that a caller sets with `setAuthenticationHeaderOverrides` or
  `setConfigurationHeaderOverrides` apply to every host, as before, and such a
  call still replaces what the state holds. A caller that loaded a profile and
  then changed the host to send the same headers there sets them itself.

- <a name="profile-settings-per-host"></a>**The other settings of a connection profile apply to its host only, too.** A
  second profile that was loaded into one state kept the IDM URL, the OAuth2
  client and redirect URI of the login, the login journey and the sign-in
  preferences of the first, where it held none of its own, and could save them
  into its profile. What a profile or a login says about a host now counts for
  that host only, the next profile that is loaded takes its place, and another
  host does not get it. Values that a caller sets apply to every host, as
  before. A caller that loaded a profile and then changed the host to use the
  same settings there sets them itself.

- <a name="service-account-without-key"></a>**A service account without a key has no key.** `setServiceAccountJwk` turned
  `undefined` or `null` into an empty object, which counted as a key: loading and
  saving a connection profile without a service account wrote an empty
  `encodedSvcacctJwk`, and `FRODO_SA_JWK` was hidden once such a profile was
  loaded. An empty value now leaves the state without a key, so the variable
  applies where the profile holds none, as `FRODO_SA_ID` does.

- <a name="sign-in-saves"></a>**The save of a sign-in does not write what only an environment variable
  gives (breaking).** A sign-in with a connection profile saves the profile
  again. In 4.x that save also wrote the values of environment variables, so
  what was set for one run was used by every later one. It now writes none of
  `FRODO_IDM_HOST`, `FRODO_USERNAME`, `FRODO_PASSWORD`, `FRODO_LOG_KEY`,
  `FRODO_LOG_SECRET`, `FRODO_SA_ID`, `FRODO_SA_JWK`,
  `FRODO_AMSTER_PRIVATE_KEY`, `FRODO_AUTHENTICATION_SERVICE`,
  `FRODO_LOGIN_CLIENT_ID`, `FRODO_LOGIN_REDIRECT_URI` and `FRODO_IGA`; the
  profile keeps what it holds. The ID and the key of a service account are
  written together or not at all. A save that is asked for
  (`saveConnectionProfile`) stores these values as before, and so does
  everything a caller sets in the state. A caller that saves on its own, without
  being asked, passes `automatic: true`. `state.getAmsterPrivateKey()` no longer
  puts the key of the variable into the state.

**Deprecation**:

The `options` parameter of the export and import functions of
`frodo.oauth2oidc.issuer` (`OAuth2TrustedJwtIssuerExportOptions` and
`OAuth2TrustedJwtIssuerImportOptions`) is **deprecated** since 5.0.0: the options
have no effect, a trusted JWT issuer has no scripts. The parameter is kept so
that no caller breaks and will be removed in the next major version.

The `@rockcarver/frodo-lib/types/<module>` deep-import subpath is
**deprecated** since 4.12.0: it only resolves under the legacy
`moduleResolution: node` mode (TypeScript 6 deprecates, TypeScript 7
removes). Migrate to root imports — all data-model types are exported from
the root entry:

```
// before (deprecated)
import { type TreeSkeleton } from '@rockcarver/frodo-lib/types/api/TreeApi';

// after
import { type TreeSkeleton } from '@rockcarver/frodo-lib';
```

#### One ES module build instead of two

5.0.0 ships one JavaScript build, `dist/index.mjs`, instead of a CommonJS
bundle (`dist/index.js`) and an ES module bundle. `require()`, `import` and
`import()` of `@rockcarver/frodo-lib` all load the same file, so a program that
mixes them now gets one `state` object and one `FrodoError` class (before, each
format had its own copy of both). `package.json` keeps `"type": "commonjs"`, has
no `module` field, and says `"node": ">=22.12"` in `engines`: from Node.js 22.12
on, `require()` loads an ES module without a flag. The reasons are in the
[decision record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0020-frodo-lib-ships-one-es-module-build-that-commonjs-programs-can-require.md).

Still working: `const { frodo, state } = require('@rockcarver/frodo-lib')`,
`FrodoError` (`new`, `extends`, `instanceof`), the `createInstance*` factories,
`require.resolve`, workers and forked processes, `Object.keys`, a spread and
`Object.assign` of the result, patching a member of the facade
(`lib.frodo.login.getTokens = stub`), TypeScript programs (5.4 and later were
checked) under `commonjs`, `node16`, `nodenext` and `bundler` module
resolution (the package ships `index.d.cts` for `require`), ts-node, tsx, and
esbuild bundles. The
`./types/*` deep-import subpath is unchanged.

Four things break:

1. **Jest in CommonJS mode cannot load the real library.** `require()` of the
   package in a test fails with `Must use import to load ES Module`; Jest refuses
   to `require` an ES module file, and no ES-module-only package can change that.
   A `jest.mock('@rockcarver/frodo-lib', () => ({ ... }))` with a factory still
   works, because the real module is never loaded. To use the real library write
   the tests as ES modules and run Jest 30 with
   `NODE_OPTIONS=--experimental-vm-modules` (measured on Node.js 24.9 or later;
   it did not work with Jest 29), or stay on 4.x.
2. **Node.js older than 22.12 cannot `require()` the package.** Node.js 22.0 to
   22.11 and 20.0 to 20.18, and any Node.js started with
   `--no-experimental-require-module`, throw `ERR_REQUIRE_ESM`. Upgrade to
   Node.js 22.12 or later (22.12.0 prints one `ExperimentalWarning` on the first
   `require()`, later versions print nothing), or load the package with
   `import()`, which works on every version.
3. **Clearing `require.cache` no longer resets the library.**
   `delete require.cache[require.resolve('@rockcarver/frodo-lib')]` followed by
   `require()` returns the same module with its `state` kept. To get a fresh
   state create an instance with `frodo.createInstance(...)` (it has a `state`
   of its own), or run the code in a separate process.
4. **The result of `require()` and the namespace of `import` differ in one
   key.** The JavaScript of the package exports a fourth name, `module.exports`
   (the type declarations do not list it, so TypeScript before 5.6 can still
   read them): a plain object that holds `FrodoError`, `frodo` and `state`,
   which is what Node.js returns from `require()` (the module namespace object of an ES module is sealed and
   has no prototype, so `lib.hasOwnProperty('frodo')`, `String(lib)` and
   assigning a top-level member would throw without it). `Object.keys` of
   `await import('@rockcarver/frodo-lib')` now lists `module.exports` next to
   the three names; skip it if you enumerate the keys. Assigning to a member of
   the object that `require()` returns (`lib.frodo = stub`) changes that object
   only, not what `import` callers read; patch a member of the facade instead
   (`lib.frodo.login.getTokens = stub`), which is the same object for everyone.
   The object that `require()` returns also prints differently from the one of
   4.x: `Object.prototype.toString.call(lib)` and `String(lib)` give
   `[object Object]` instead of `[object Module]`, and it has no
   `Symbol.toStringTag` key (its only own keys are the three names).

## Upgrading to 4.x

### From 3.x

**All functions deprecated since v2.0.0 were removed in 4.0.0** (verified
against the runtime surface), with one exception noted below.

- `frodo.admin`: `listOAuth2CustomClients`, `listOAuth2AdminClients`, `listNonOAuth2AdminStaticUserMappings`, `addAutoIdStaticUserMapping`, `grantOAuth2ClientAdminPrivileges`, `revokeOAuth2ClientAdminPrivileges`, `createOAuth2ClientWithAdminPrivileges`, `createLongLivedToken`, `removeStaticUserMapping`, `hideGenericExtensionAttributes`, `showGenericExtensionAttributes`, `repairOrgModel`
- `frodo.login`: `getAccessTokenForServiceAccount` (replaced by `validateServiceAccount` in `frodo.cloud.serviceAccount`, same input and output)
- `frodo.agent`: `getAgents`, `getAgent`, `getAgentByTypeAndId`, `getIdentityGatewayAgents`, `getIdentityGatewayAgent`, `putIdentityGatewayAgent`, `getJavaAgents`, `getJavaAgent`, `putJavaAgent`, `getWebAgents`, `getWebAgent`, `putWebAgent`
- `frodo.saml2.circlesOfTrust`: `getCirclesOfTrust`, `getCircleOfTrust`
- `frodo.email.template`: `getEmailTemplates`, `getEmailTemplate`, `putEmailTemplate`
- `frodo.idm.config`: `getConfigEntityTypes`, `getConfigEntitiesByType`, `getConfigEntity`, `putConfigEntity`, `testConnectorServers`
- `frodo.oauth2oidc.external`: `getSocialIdentityProviders`, `getSocialProvider`, `putProviderByTypeAndId`, `deleteSocialProvider`, `exportSocialProvider`, `exportSocialProviders`, `importSocialProvider`, `importFirstSocialProvider`, `importSocialProviders`
- `frodo.authn.journey`: `getJourneys`, `getJourney`, `importAllJourneys`, `findOrphanedNodes`, `removeOrphanedNodes`
- `frodo.oauth2oidc.client`: `getOAuth2Clients`, `getOAuth2Client`, `putOAuth2Client`
- `frodo.oauth2oidc.provider`: `getOAuth2Provider`
- `frodo.oauth2oidc.issuer`: `getOAuth2TrustedJwtIssuers`, `getOAuth2TrustedJwtIssuer`, `putOAuth2TrustedJwtIssuer`
- `frodo.idm.organization`: `getOrganizations`
- `frodo.authz.policy`: `getPolicies`, `getPoliciesByPolicySet`, `getPolicy`, `putPolicy`
- `frodo.authz.policySet`: `getPolicySets`, `getPolicySet`
- `frodo.realm`: `getRealms`, `getRealmByName`, `putRealm`
- `frodo.authz.resourceType`: `getResourceType`, `getResourceTypes`, `getResourceTypeByName`
- `frodo.saml2.entityProvider`: `getSaml2ProviderStubs`, `getProviderMetadataUrl`, `getProviderMetadata`, `getSaml2ProviderStub`, `getSaml2Provider`
- `frodo.script`: `getScripts`, `getScript`, `getScriptByName`, `putScript`
- `frodo.theme`: `getThemes`, `getTheme`, `getThemeByName`, `putTheme`, `putThemeByName`, `putThemes`
- `frodo.cloud.adminFed`: `getAdminFederationProviders`, `getAdminFederationProvider`, `putProviderByTypeAndId`
- `frodo.cloud.secret`: `getSecrets`, `getSecret`, `putSecret`, `setSecretDescription`, `getSecretVersions`, `createNewVersionOfSecret`, `getVersionOfSecret`, `setStatusOfVersionOfSecret`

Naming pattern: the removed `get*`/`put*` functions were replaced by
`read*`/`update*`/`create*`/`delete*` equivalents on the same module
(e.g. `getJourneys` → `readJourneys`, `putTheme` → `updateTheme`), with the
deprecation notice on each removed function naming its replacement.

**Overlooked in 4.0.0** — the four deprecated `frodo.cloud.variable`
functions and the journey/node classification functions were not removed in
4.0.0; they remained deprecated through the 4.x line and were **removed in
5.0.0** (see "Upgrading to 5.x").

### Node.js version matrix changes in 4.x

- Dropped support for Node.js 18 (and 20 is no longer tested); Node.js 22,
  24, and 26 are tested.

---

## Maintaining This Guide

When a release removes or deprecates a public function:

1. Add the removal to the **target major's** section (e.g. "Upgrading to
   5.x / From 4.x") with the one-line-per-module format: module path,
   comma-separated function names, and the replacement where one exists.
2. Keep the README's _Breaking changes_ section in
   [.github/README.md](.github/README.md) as a short summary that links
   here for the full list.
3. Verify against the runtime before publishing: every listed function
   should actually be absent (or present, for deprecations) in the built
   `dist/`.
