<!-- README.md for GitHub; the one for NPM is ../README.md. -->

# Frodo Library 5.x - @rockcarver/frodo-lib

A library to manage PingOne Advanced Identity Cloud environments, ForgeOps deployments, and classic deployments. It ships as one ES module build that both `import` and `require` load (Node.js 22.12 or later).

Frodo-lib powers [frodo-cli](https://github.com/rockcarver/frodo-cli), the command line tool to manage SaaS and self-hosted deployments. This includes the capability metadata and registry (`frodo-lib`'s `mcp` module) behind frodo-cli's turn-key MCP server — see frodo-cli's [MCP Server](https://github.com/rockcarver/frodo-cli#mcp-server) docs if you're looking to use MCP; frodo-lib itself doesn't run one, though it's the primitive a custom MCP integration built directly on the library could use.

## Quick Nav

- [New In 5.x](#new-in-5x)
- [About](#about)
- [Considerations](#considerations)
- [Installing](#installing)
- [Using the library](#using-the-library)
- [Recording and replaying HTTP traffic](#recording-and-replaying-http-traffic)
- [Library API docs](#library-api-docs)
- [Upgrading from 4.x](https://github.com/rockcarver/frodo-lib/blob/main/UPGRADING-5.md)
- [Migration guide](https://github.com/rockcarver/frodo-lib/blob/main/MIGRATION.md)
- [Request features or report issues](#feature-requests)
- [Contributing](#contributing)
- [Maintaining](#maintaining)

## New In 5.x

### Root-entry type exports

Since 4.12.0, the data-model types (skeletons, export/import option
interfaces, shared model types) are exported from the root entry — see
[Using the library](#using-the-library) for the TypeScript import pattern.
The per-file `./types/*` deep-import subpath is deprecated.

### Node.js Versions

- 5.x (current): needs Node.js 22.12 or later, the first 22.x that can `require()` an ES module without a flag; tested against Node.js 22, 24, and 26 (the CI matrix).
- 4.x: added support for Node.js 22, 24, and 26; dropped support for
  Node.js 18 and 20.

### Breaking changes and migration

Upgrading from 4.x? Start with the [upgrade guide](https://github.com/rockcarver/frodo-lib/blob/main/UPGRADING-5.md).

Full migration guidance — every removed and deprecated value per major
version, with replacements — is maintained in the
[Migration Guide](../MIGRATION.md). Summary:

- **4.0.0** removed all functions deprecated since v2.0.0 (the legacy
  `get*`/`put*` naming, replaced by `read*`/`update*`/`create*`/
  `delete*` equivalents on the same module). Four deprecated
  `frodo.cloud.variable` functions and the journey/node classification
  functions were overlooked; **5.0.0** removes them.
- **5.0.0** removes the four deprecated `frodo.cloud.variable` functions
  (`getVariable`, `getVariables`, `putVariable`, `setVariableDescription`;
  replaced by `readVariable`, `readVariables`, `createVariable`/
  `updateVariable`, `updateVariableDescription`) and the journey/node
  classification functions deprecated in 4.0.0: `frodo.authn.journey`
  (`isCustomJourney`, `isPremiumJourney`, `isCloudOnlyJourney`,
  `getJourneyClassification`, `JourneyClassificationType`,
  `JourneyClassification`) and `frodo.authn.node` (`isPremiumNode`,
  `isCloudOnlyNode`, `isCloudExcludedNode`, `isDeprecatedNode`,
  `isCustomNode`, `getNodeClassification`, `NodeClassificationType`,
  `NodeClassification`) — removed without replacement, as the product no
  longer classifies journeys or nodes.
- **5.0.0** encrypts the secrets of a classic export: a caller that reads what
  an `export*` function returns calls `frodo.utils.secrets.decryptSecrets`
  (see the [Migration Guide](../MIGRATION.md)).
- **5.0.0** removes function and constant exports from the package root.
  Use the `frodo.mcp`, `frodo.utils.terminal`, and
  `frodo.idm.managed.schema` facades; internal MCP helpers have no replacement.
  The root retains only `frodo`, `state`, and `FrodoError` at runtime; type
  exports remain available. (The built JavaScript also carries a `module.exports`
  export for `require()`; the types do not list it.)
- **5.0.0** ships one ES module build (`dist/index.mjs`) instead of a CommonJS
  and an ES module build. `require()` needs Node.js 22.12 or later, Jest in
  CommonJS mode cannot load the real library, and clearing `require.cache` no
  longer resets it; see the [Migration Guide](../MIGRATION.md#one-es-module-build-instead-of-two).
- **5.0.0** takes software publishers out of the generic `frodo.agent`
  functions: use `frodo.oauth2oidc.publisher`. A full export holds them under
  `softwarePublisher` (see the [Migration Guide](../MIGRATION.md)).
- **5.0.0** no longer saves the password, service account key, log API key or
  Amster key of an upper environment (UAT, staging, production, or one that
  cannot be read) of PingOne Advanced Identity Cloud into a connection profile
  while the master key is a file on the local disk (error code
  `CREDENTIAL_STORAGE_REFUSED`); see the
  [Behavior changes](../MIGRATION.md#upgrading-to-5x) in the migration guide.
- **5.x** deprecates the `./types/*` deep-import subpath (see
  [Using the library](#using-the-library)).
- **5.0.0** widens the type of a token signing key from `JwkRsa` to
  `JwkPrivate` (RSA, EC, Ed25519 or ML-DSA) and signs with the algorithm of the
  key; an RSA key signs as before; see the
  [Behavior changes](../MIGRATION.md#upgrading-to-5x) in the migration guide.
- **5.x** journey imports now validate structural references by default; see
  [Behavior changes](../MIGRATION.md#upgrading-to-5x) in the migration guide
  for batch behavior, opt-outs, and the validation API.
- **5.0.0** calls the entries of the MCP capability catalog capabilities, not
  skills: the tools `frodo_find_skills` and `frodo_describe_skill` become
  `frodo_find_capabilities` and `frodo_describe_capability`, and the arguments
  and result fields follow, without aliases; see the entry on the capability
  names in the [Behavior changes](../MIGRATION.md#upgrading-to-5x) of the
  migration guide.

### Deprecations

- Deprecated the `@rockcarver/frodo-lib/types/<module>` deep-import
  subpath since 4.12.0: it only resolves under the legacy
  `moduleResolution: node` mode, which TypeScript 6 deprecates and 7
  removes. Migrate to root imports — see
  [Using the library](#using-the-library). Planned for removal in a
  future major.

## About

### How Frodo Works

The library is multi-instantiable: each `frodo` instance connects to one Ping Identity Platform instance at a time, and multiple instances can run concurrently — e.g. to synchronize configuration between a source and a target environment. (Frodo Library 1.x operated using a global singleton, making it impossible to connect to more than one platform instance at a time.)

The library exposes two main types describing its modules ([Frodo](https://rockcarver.github.io/frodo-lib/types/Reference.Frodo.html)) and state ([State](https://rockcarver.github.io/frodo-lib/types/Reference.State.html)). Each module in turn exports its collection of functions as a type as well. Exposing the library structure as types enables auto-completion for both JS and TS developers with properly configured IDEs like Visual Studio Code and also serves as an abstraction layer between what the library exposes vs what and how it's implemented.

The `frodo` default instance (and each factory-created instance) organizes functionality into modules — see the module table below — and every module function takes the instance's `state` (connection details, tokens, and settings) implicitly, so calls stay concise. A default singleton-style instance is available as `frodo` for quick scripts; use the `createInstance*` factory functions when you need concurrent connections to more than one instance.

### Modules

List of modules that have been updated and/or added by version:

| Module                         | Since | Capabilities                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| frodo.admin                    | 1.0.0 | Library of common and complex admin tasks.                                                                                                                                                                                                                                                                                                                                                                             |
| frodo.agent                    | 1.0.0 | Manage web, java, and gateway agents.                                                                                                                                                                                                                                                                                                                                                                                  |
| frodo.am.config                | 3.0.1 | Manage all AM entities that are not otherwise managed in Frodo (chains, modules, tree config, servers, webhooks, etc.)                                                                                                                                                                                                                                                                                                 |
| frodo.app                      | 2.0.0 | Manage platform applications and dependencies.                                                                                                                                                                                                                                                                                                                                                                         |
| frodo.app.template             | 5.0.0 | Read the application template catalog and the templates of the tenant.                                                                                                                                                                                                                                                                                                                                                 |
| frodo.authn.journey            | 1.0.0 | Manage authentication journeys.                                                                                                                                                                                                                                                                                                                                                                                        |
| frodo.authn.node               | 1.0.0 | Manage authentication nodes.                                                                                                                                                                                                                                                                                                                                                                                           |
| frodo.authn.settings           | 2.0.0 | Manage realm-wide authentication settings.                                                                                                                                                                                                                                                                                                                                                                             |
| frodo.authz.policy             | 1.0.0 | Manage authorization policies and dependencies.                                                                                                                                                                                                                                                                                                                                                                        |
| frodo.authz.policySet          | 1.0.0 | Manage policy sets and dependencies.                                                                                                                                                                                                                                                                                                                                                                                   |
| frodo.authz.resourceType       | 1.0.0 | Manage resource types and dependencies.                                                                                                                                                                                                                                                                                                                                                                                |
| frodo.cache                    | 2.0.0 | Token cache management exposed through the library but primarily used internally.                                                                                                                                                                                                                                                                                                                                      |
| frodo.cloud.adminFed           | 1.0.0 | Manage PingOne Advanced Identity Cloud admin federation.                                                                                                                                                                                                                                                                                                                                                               |
| frodo.cloud.env                | 2.0.3 | Manage PingOne Advanced Identity Cloud environment settings (custom domains, cookie domains, federation enforcement, release, SSO cookie config, etc.).                                                                                                                                                                                                                                                                |
| frodo.cloud.env.cert           | 2.0.3 | Manage certificates in PingOne Advanced Identity Cloud                                                                                                                                                                                                                                                                                                                                                                 |
| frodo.cloud.env.csr            | 2.0.3 | Manage certificate signing requests in PingOne Advanced Identity Cloud                                                                                                                                                                                                                                                                                                                                                 |
| frodo.cloud.env.promotion      | 2.0.3 | Manage promotions in PingOne Advanced Identity Cloud                                                                                                                                                                                                                                                                                                                                                                   |
| frodo.cloud.esvCount           | 2.0.2 | Obtain environment secrets and variables (ESV) count information for PingOne Advanced Identity Cloud.                                                                                                                                                                                                                                                                                                                  |
| frodo.cloud.feature            | 1.0.0 | List, install and uninstall the features of both frameworks, IDM tenant-configuration features and environment features (`frodo.cloud.env` holds the environment layer).                                                                                                                                                                                                                                               |
| frodo.cloud.idmFeature         | 4.6.0 | Read, validate, and install IDM tenant-configuration features (`frodo.cloud.feature` lists and installs the features of both frameworks, and routes an IDM id here).                                                                                                                                                                                                                                                   |
| frodo.cloud.iga                | 4.0.0 | Manage Identity Governance (IGA) configuration: workflows, certification templates, events, glossary, request forms, and request types.                                                                                                                                                                                                                                                                                |
| frodo.cloud.iga.workflow       | 4.0.0 | Export, import, and delete IGA workflows.                                                                                                                                                                                                                                                                                                                                                                              |
| frodo.cloud.log                | 1.0.0 | Access PingOne Advanced Identity Cloud debug and audit logs.                                                                                                                                                                                                                                                                                                                                                           |
| frodo.cloud.secret             | 1.0.0 | Manage secrets in PingOne Advanced Identity Cloud.                                                                                                                                                                                                                                                                                                                                                                     |
| frodo.cloud.serviceAccount     | 1.0.0 | Manage service accounts in PingOne Advanced Identity Cloud.                                                                                                                                                                                                                                                                                                                                                            |
| frodo.cloud.startup            | 1.0.0 | Apply changes to secrets and variables and restart services in PingOne Advanced Identity Cloud.                                                                                                                                                                                                                                                                                                                        |
| frodo.cloud.variable           | 1.0.0 | Manage variables in PingOne Advanced Identity Cloud.                                                                                                                                                                                                                                                                                                                                                                   |
| frodo.cloud.wsfed              | 4.0.0 | Manage WS-Federation in PingOne Advanced Identity Cloud (SP connections, IdP adapters, authentication policies, signing keys, federation info, virtual host names).                                                                                                                                                                                                                                                    |
| frodo.config                   | 2.0.0 | Manage the whole platform configuration.                                                                                                                                                                                                                                                                                                                                                                               |
| frodo.conn                     | 1.0.0 | Manage connection profiles.                                                                                                                                                                                                                                                                                                                                                                                            |
| frodo.email.template           | 1.0.0 | Manage email templates (IDM).                                                                                                                                                                                                                                                                                                                                                                                          |
| frodo.idm.config               | 2.0.0 | Manage any IDM configuration object.                                                                                                                                                                                                                                                                                                                                                                                   |
| frodo.idm.connector            | 2.0.0 | Manage IDM connector configuration.                                                                                                                                                                                                                                                                                                                                                                                    |
| frodo.idm.crypto               | 2.0.0 | Encrypt and decrypt IDM configuration values (attribute-level encryption for sensitive configuration data).                                                                                                                                                                                                                                                                                                            |
| frodo.idm.managed              | 1.0.0 | Manage IDM managed object schema (managed.json).                                                                                                                                                                                                                                                                                                                                                                       |
| frodo.idm.managed.schema       | 4.6.0 | Manage individual managed-object schema properties. Relationship-property CRUD (`readManagedObjectSchemaProperty`/`updateManagedObjectSchemaProperty`/`removeManagedObjectSchemaProperty`) via IDM's dedicated v2 schema API requires IDM 7.5+ (Cloud always qualifies; not reachable on classic, which has no IDM at all); also supports auto-creating a bidirectional relationship's reverse side in the same write. |
| frodo.idm.managedSystem        | 4.6.0 | Manage managed-system-object (`svcacct`, `teammember`) records. Read-only for schema (see `frodo.idm.managedSystem.schema`).                                                                                                                                                                                                                                                                                           |
| frodo.idm.managedSystem.schema | 4.6.0 | Read managed-system-object schema (`svcacct`, `teammember`). Read-only -- these are Ping-owned system types, not user-customizable.                                                                                                                                                                                                                                                                                    |
| frodo.idm.mapping              | 2.0.0 | Manage IDM mappings (sync.json).                                                                                                                                                                                                                                                                                                                                                                                       |
| frodo.idm.organization         | 1.0.0 | Limited Org Model management exposed through the library but primarily used internally.                                                                                                                                                                                                                                                                                                                                |
| frodo.idm.recon                | 2.0.0 | Read, start, cancel IDM recons.                                                                                                                                                                                                                                                                                                                                                                                        |
| frodo.idm.remoteProxy          | 5.0.0 | Manage IDM remote proxies.                                                                                                                                                                                                                                                                                                                                                                                             |
| frodo.idm.script               | 2.0.0 | Compile and evaluate IDM scripts.                                                                                                                                                                                                                                                                                                                                                                                      |
| frodo.idm.staticUserMapping    | 5.0.0 | Manage the static user mappings of the IDM authentication configuration.                                                                                                                                                                                                                                                                                                                                               |
| frodo.idm.system               | 2.0.0 | Manage data in connected systems.                                                                                                                                                                                                                                                                                                                                                                                      |
| frodo.info                     | 1.0.0 | Obtain information about the connected instance and authenticated identity.                                                                                                                                                                                                                                                                                                                                            |
| frodo.login                    | 1.0.0 | Authenticate and obtain necessary tokens.                                                                                                                                                                                                                                                                                                                                                                              |
| frodo.mcp                      | 5.0.0 | MCP support: capability profiles and policy, discovery and the service behind an MCP server.                                                                                                                                                                                                                                                                                                                           |
| frodo.oauth2oidc.cimd          | 5.0.0 | Manage CIMD profiles.                                                                                                                                                                                                                                                                                                                                                                                                  |
| frodo.oauth2oidc.client        | 1.0.0 | Manage OAuth 2.0 clients.                                                                                                                                                                                                                                                                                                                                                                                              |
| frodo.oauth2oidc.endpoint      | 2.0.0 | Limited OAuth 2.0 grant flows exposed through the library but primarily used internally.                                                                                                                                                                                                                                                                                                                               |
| frodo.oauth2oidc.external      | 1.0.0 | Manage external OAuth 2.0/OIDC 1.0 (social) identity providers.                                                                                                                                                                                                                                                                                                                                                        |
| frodo.oauth2oidc.issuer        | 2.0.0 | Manage trusted OAuth 2.0 JWT issuers.                                                                                                                                                                                                                                                                                                                                                                                  |
| frodo.oauth2oidc.provider      | 1.0.0 | Manage the realm OAuth 2.0 provider.                                                                                                                                                                                                                                                                                                                                                                                   |
| frodo.oauth2oidc.publisher     | 5.0.0 | Manage OAuth 2.0 software publishers.                                                                                                                                                                                                                                                                                                                                                                                  |
| frodo.rawConfig                | 4.0.0 | Export raw IDM configuration.                                                                                                                                                                                                                                                                                                                                                                                          |
| frodo.realm                    | 1.0.0 | Manage realms.                                                                                                                                                                                                                                                                                                                                                                                                         |
| frodo.role                     | 3.0.1 | Manage Internal Roles.                                                                                                                                                                                                                                                                                                                                                                                                 |
| frodo.roleSystem               | 5.0.0 | Manage the internal system roles of the platform, which `frodo.role` leaves out.                                                                                                                                                                                                                                                                                                                                       |
| frodo.saml2.circlesOfTrust     | 1.0.0 | Manage SAML 2.0 circles of trust.                                                                                                                                                                                                                                                                                                                                                                                      |
| frodo.saml2.entityProvider     | 1.0.0 | Manage SAML 2.0 entity providers.                                                                                                                                                                                                                                                                                                                                                                                      |
| frodo.script                   | 1.0.0 | Manage access management scripts.                                                                                                                                                                                                                                                                                                                                                                                      |
| frodo.scriptType               | 3.0.1 | Manage access management script types. Since 4.6.0, also introspects the bindings (available objects/APIs) exposed to scripts running in a given scripting context via `readScriptBindings`. Since 5.0.0, also reads and updates the engine configuration of a script type, a server-wide setting.                                                                                                                     |
| frodo.secretStore              | 3.0.1 | Manage access management secret stores in classic and forgeops deployments.                                                                                                                                                                                                                                                                                                                                            |
| frodo.security                 | 5.0.0 | Experimental: scan the security posture of an environment against checks and a baseline, and mitigate findings.                                                                                                                                                                                                                                                                                                        |
| frodo.server                   | 3.0.1 | Manage access management servers in classic and forgeops deployments.                                                                                                                                                                                                                                                                                                                                                  |
| frodo.service                  | 1.0.0 | Manage access management services.                                                                                                                                                                                                                                                                                                                                                                                     |
| frodo.session                  | 2.0.0 | Limited session management exposed through the library but primarily used internally.                                                                                                                                                                                                                                                                                                                                  |
| frodo.site                     | 3.0.1 | Manage access management sites in classic and forgeops deployments.                                                                                                                                                                                                                                                                                                                                                    |
| frodo.state                    | 1.0.0 | Manage library state.                                                                                                                                                                                                                                                                                                                                                                                                  |
| frodo.theme                    | 1.0.0 | Manage platform themes (hosted pages).                                                                                                                                                                                                                                                                                                                                                                                 |
| frodo.user                     | 3.0.1 | Manage access management users in classic deployments.                                                                                                                                                                                                                                                                                                                                                                 |
| frodo.utils.constants          | 1.0.0 | Access relevant library constants.                                                                                                                                                                                                                                                                                                                                                                                     |
| frodo.utils.jose               | 1.0.0 | Jose utility functions exposed through the library but primarily used internally.                                                                                                                                                                                                                                                                                                                                      |
| frodo.utils.json               | 1.0.0 | JSON utility functions exposed through the library but primarily used internally.                                                                                                                                                                                                                                                                                                                                      |
| frodo.utils.secrets            | 5.0.0 | Mask, encrypt and decrypt the secrets of exported data.                                                                                                                                                                                                                                                                                                                                                                |
| frodo.utils.terminal           | 5.0.0 | Terminal colors and themes.                                                                                                                                                                                                                                                                                                                                                                                            |
| frodo.utils.version            | 1.0.0 | Utility functions to obtain current library version and available released versions.                                                                                                                                                                                                                                                                                                                                   |

### Browser and Device Login

`frodo.login.getTokensInteractive({ promptHandler })` signs a person in through the browser instead of with a password or a service account. The `promptHandler` shows the login step to that person: a URL to open for the authorization code flow with PKCE, or a URL and a code for the device authorization flow (`useDeviceFlow: true`). PingOne Advanced Identity Cloud has built-in OAuth 2.0 clients for this. ForgeOps and classic deployments need a public client of your own (`loginClientId`). A browser login on them gets an Access Management session only when that client runs a script that adds the session id to the access token; a device login never gets one. Without a session, classic deployments refuse the login, and on ForgeOps the Access Management operations work only if Access Management accepts the bearer token.

### Secure Token Caching

The library uses a secure token cache, which is active by default. The cache makes it so that when the `frodo.login.getTokens()` method is called, available tokens are updated in `state` from cache and if none are available, they are obtained from the instance configured in `state`. The cache is tokenized and encrypted on disk, so it persists across library instantiations. You can disable the cache by either setting the `FRODO_NO_CACHE` environment variable or by calling `state.setUseTokenCache(false)` from your application.
You can change the default location of the cache (`~/.frodo/TokenCache.json`) by either setting the `FRODO_TOKEN_CACHE_PATH` environment variable or by calling `state.setTokenCachePath('/path/to/cache.json')`. The cache keeps one encrypted file per entry (host, token type and subject) in a directory next to that path, named like it without its extension (`~/.frodo/TokenCache/`), so several processes can use it at the same time. A cache hit writes nothing, and a file that cannot be read counts as a miss and is replaced by the next login.

### Automatic Token Refresh

The library automatically refreshes session and access tokens before they expire. Combined with the token cache, the library maintains a set of valid tokens in `state` at all times until it is shut down. If you do not want to automatically refresh tokens, set the `autoRefresh` parameter (2nd param) of your `frodo.login.getTokens()` call to `false`.

### Node.js Versions

| Node.js |   frodo-lib 1.x    |   frodo-lib 2.x    |   frodo-lib 3.x.   | _**frodo-lib 4.x**_ |   frodo-lib 5.x    |
| :-----: | :----------------: | :----------------: | :----------------: | :-----------------: | :----------------: |
|   14    | :white_check_mark: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign:  | :heavy_minus_sign: |
|   16    | :white_check_mark: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign:  | :heavy_minus_sign: |
|   18    | :heavy_minus_sign: | :white_check_mark: | :white_check_mark: | :heavy_minus_sign:  | :heavy_minus_sign: |
|   20    | :heavy_minus_sign: | :white_check_mark: | :white_check_mark: | :heavy_minus_sign:  | :heavy_minus_sign: |
|   22    | :heavy_minus_sign: | :white_check_mark: | :white_check_mark: | :white_check_mark:  | 22.12 or later     |
|   24    | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :white_check_mark:  | :white_check_mark: |
|   26    | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :white_check_mark:  | :white_check_mark: |
|   28    | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign: | :heavy_minus_sign:  | :heavy_minus_sign: |

The table reflects the Node.js versions each release line was tested
against. The test matrix currently runs Node 22 (the latest 22.x), 24, and 26. frodo-lib 5.x needs Node.js 22.12 or later because it is one ES module build that `require()` loads.

## Considerations

### Platform Passwords And Secrets

Platform passwords and secrets are configuration values that are stored encrypted as part of platform configuration. Examples are oauth2 client secrets or service account passwords.

Frodo never writes a secret in the clear. Most platform secrets are not returned by the tenant and so are not exported: the platform supports configuration placeholders and environment secrets and variables, which separate the functional configuration from sensitive values, and `frodo` assumes administrators take full advantage of them. Where the APIs support it, administrators can seed import data with raw secrets and `frodo` will import them.

A secret that the tenant does return in the clear, for example some journey node settings or a private key set, is encrypted in an export with frodo's key, so that export and import move configuration without a secret store:

- The key is `FRODO_EXPORT_KEY` when it is set, which is used for export files only, else frodo's master key (`FRODO_MASTER_KEY`, or the master key file, by default `~/.frodo/masterkey.key`). An export makes the master key file when there is none: back it up.
- To move an export to another machine, set `FRODO_EXPORT_KEY` to the same value on both. Use a long random value, for example from `openssl rand -base64 32`: whoever has the file can try guesses of a short key.
- An encrypted value opens only where the export wrote it: in the same kind of object, at the same place in it, with the same ids, names and types on the way. The realm and the host are not part of that, so an export imports into another realm or environment. An import refuses a file in which an encrypted value stands elsewhere. A push of a raw configuration object opens none.
- The address fields of an object, such as a host or a URL, are not tied to its secrets. Someone who can edit an export can change where a secret is used, so review changes to hosts and URLs before you import.
- An import without the key writes everything else and leaves the tenant's secrets as they are, with a warning. It never makes a key.
- A pull writes a variable or a reference in place of a secret, which a push fills.

### Advanced Identity Cloud Environment Secrets And Variables (ESVs)

Frodo supports exporting and importing of ESV secret values. (ESV secret values are encrypted by the tenant, not with frodo's key.) To leave stuartship of secret values with the cloud environment where they belong, frodo always encrypts values using either encryption keys from the source environment (default) or the target environment. Frodo never exports secrets in the clear.

## Installing

### Developer Mode

For those who want to contribute or are just curious about the build process.

- Make sure you have **Node.js 22.12** or newer (**26** preferred — the CI matrix runs 22, 24, and 26) and npm installed.
- Clone this repo
  ```console
  git clone https://github.com/rockcarver/frodo-lib.git
  ```
- Install dependencies via NPM
  ```console
  cd frodo-lib
  npm ci
  ```

### NPM package

If you are a node developer and want to use frodo-lib as a library for your own applications, you can install the npm package:

- To install the latest version as a dependency for you own application:
  ```console
  npm i @rockcarver/frodo-lib
  ```
- To install the latest pre-release:
  ```console
  npm i @rockcarver/frodo-lib@next
  ```

## Using the library

### Import the library members ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L1-L6)):

```javascript
import {
  // default instance
  frodo,
  // default state
  state,
} from '@rockcarver/frodo-lib';
```

### Require the library members ([CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L1-L6)):

```javascript
const {
  // default instance
  frodo,
  // default state
  state,
} = require('@rockcarver/frodo-lib');
```

`require()` loads the same ES module build as `import`, so both give one `state` and one `FrodoError`. It needs Node.js 22.12 or later; Node.js before 20.19, and 22.0 to 22.11, throw `ERR_REQUIRE_ESM`, and Jest in CommonJS mode cannot load the real library. The [Migration Guide](../MIGRATION.md#one-es-module-build-instead-of-two) lists what changed.

### Import data-model types (TypeScript)

The data-model types (skeletons, export/import option interfaces,
shared model types — e.g. `TreeSkeleton`, `ScriptExportInterface`,
`IdObjectSkeletonInterface`) are exported from the root entry and work
under every TypeScript `moduleResolution` mode:

```typescript
import {
  frodo,
  type FullExportInterface,
  type TreeSkeleton,
} from '@rockcarver/frodo-lib';
```

The per-file `@rockcarver/frodo-lib/types/<module>` deep-import subpath is
**deprecated** (it only resolves under the legacy `moduleResolution: node`
mode, which TypeScript 6 deprecates and TypeScript 7 removes) and will be
removed in a future major release. Use root imports instead.

### Use the library

Create a new instance using factory helper function and login as service account ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L24-L61) | [CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L24-L61)):

```javascript
async function newFactoryHelperServiceAccountLogin() {
  const myFrodo1 = frodo.createInstanceWithServiceAccount(
    host1, // host base URL
    said1, // service account id
    jwk1 // service account jwk as a string
  );

  // destructure default instance for easier use of library functions
  const { getTokens } = myFrodo1.login;
  const { getInfo } = myFrodo1.info;

  // login and obtain tokens
  if (await getTokens()) {
    // obtain and print information about the instance you are connected to
    const info = await getInfo();
    console.log(
      `newFactoryHelperServiceAccountLogin: Logged in to: ${info.host}`
    );
    console.log(
      `newFactoryHelperServiceAccountLogin: Logged in as: ${info.authenticatedSubject}`
    );
    console.log(
      `newFactoryHelperServiceAccountLogin: Using bearer token: \n${info.bearerToken}`
    );
  } else {
    console.log('error getting tokens');
  }
}
newFactoryHelperServiceAccountLogin();
```

Create a new instance using factory helper function and login as admin user ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L63-L98) | [CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L63-L98)):

```javascript
async function newFactoryHelperAdminLogin() {
  const myFrodo1 = frodo.createInstanceWithAdminAccount(
    host1, // host base URL
    user1, // admin username
    pass1 // admin password
  );

  // destructure default instance for easier use of library functions
  const { getTokens } = myFrodo1.login;
  const { getInfo } = myFrodo1.info;

  // login and obtain tokens
  if (await getTokens()) {
    // obtain and print information about the instance you are connected to
    const info = await getInfo();
    console.log(`newFactoryHelperAdminLogin: Logged in to: ${info.host}`);
    console.log(
      `newFactoryHelperAdminLogin: Logged in as: ${info.authenticatedSubject}`
    );
    console.log(
      `newFactoryHelperAdminLogin: Using bearer token: \n${info.bearerToken}`
    );
  } else {
    console.log('error getting tokens');
  }
}
newFactoryHelperAdminLogin();
```

Create a new instance using factory function and login as service account ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L100-L135) | [CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L100-L135)):

```javascript
async function newFactoryServiceAccountLogin() {
  const myFrodo2 = frodo.createInstance({
    host: host2, // host base URL
    serviceAccountId: said2, // service account id
    serviceAccountJwk: JSON.parse(jwk2), // service account jwk as a JwkRsa object
  });

  // destructure default instance for easier use of library functions
  const { getTokens } = myFrodo2.login;
  const { getInfo } = myFrodo2.info;

  // login and obtain tokens
  if (await getTokens()) {
    // obtain and print information about the instance you are connected to
    const info = await getInfo();
    console.log(`newFactoryServiceAccountLogin: Logged in to: ${info.host}`);
    console.log(
      `newFactoryServiceAccountLogin: Logged in as: ${info.authenticatedSubject}`
    );
    console.log(
      `newFactoryServiceAccountLogin: Using bearer token: \n${info.bearerToken}`
    );
  } else {
    console.log('error getting tokens');
  }
}
newFactoryServiceAccountLogin();
```

Create a new instance using factory function and login as admin user ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L137-L168) | [CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L137-L168)):

```javascript
async function newFactoryAdminLogin() {
  const myFrodo2 = frodo.createInstance({
    host: host2, // host base URL
    username: user2, // admin username
    password: pass2, // admin password
  });

  // destructure default instance for easier use of library functions
  const { getTokens } = myFrodo2.login;
  const { getInfo } = myFrodo2.info;

  // login and obtain tokens
  if (await getTokens()) {
    // obtain and print information about the instance you are connected to
    const info = await getInfo();
    console.log(`newFactoryAdminLogin: Logged in to: ${info.host}`);
    console.log(
      `newFactoryAdminLogin: Logged in as: ${info.authenticatedSubject}`
    );
    console.log(
      `newFactoryAdminLogin: Using bearer token: \n${info.bearerToken}`
    );
  } else {
    console.log('error getting tokens');
  }
}
newFactoryAdminLogin();
```

Use default instance and state and login as service account ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L170-L212) | [CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L170-L212)):

```javascript
async function defaultServiceAccountLogin() {
  // destructure default instance for easier use of library functions
  const { getTokens } = frodo.login;
  const { getInfo } = frodo.info;

  // The default state instance is a singleton. It is best to reset() the state before
  // logging in to avoid interference. In this particular case no previous method in
  // this file is using the default state but it is good practice to call reset() if
  // you are not sure and need a clean state.
  state.reset();

  // host base URL
  state.setHost(host0);
  // service account id
  state.setServiceAccountId(said0);
  // service account jwk as a JwkRsa object
  state.setServiceAccountJwk(JSON.parse(jwk0));

  // login and obtain tokens
  if (await getTokens()) {
    // obtain and print information about the instance you are connected to
    const info = await getInfo();
    console.log(`defaultServiceAccountLogin: Logged in to: ${info.host}`);
    console.log(
      `defaultServiceAccountLogin: Logged in as: ${info.authenticatedSubject}`
    );
    console.log(
      `defaultServiceAccountLogin: Using bearer token: \n${info.bearerToken}`
    );
  } else {
    console.log('error getting tokens');
  }
}
await defaultServiceAccountLogin();
```

Use default instance and state and login as admin user ([ESM](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/esm/index.js#L214-L250) | [CJS](https://github.com/rockcarver/frodo-lib/blob/b7220de90478dfd3e1bb0d8b9cdcef455cb20b3b/examples/cjs/index.js#L214-L250)):

```javascript
async function defaultAdminLogin() {
  // destructure default instance for easier use of library functions
  const { getTokens } = frodo.login;
  const { getInfo } = frodo.info;

  // The default state instance is a singleton. It is best to reset() the state before
  // logging in to avoid interference. In this particular case the previous method in
  // this file is populating the state with a service account login and the admin login
  // could possibly fail.
  state.reset();

  // host base URL
  state.setHost(host0);
  // username of an admin user
  state.setUsername(user0);
  // password of the admin user
  state.setPassword(pass0);

  // login and obtain tokens
  if (await getTokens()) {
    // obtain and print information about the instance you are connected to
    const info = await getInfo();
    console.log(`defaultAdminLogin: Logged in to: ${info.host}`);
    console.log(
      `defaultAdminLogin: Logged in as: ${info.authenticatedSubject}`
    );
    console.log(`defaultAdminLogin: Using bearer token: \n${info.bearerToken}`);
  } else {
    console.log('error getting tokens');
  }
}
await defaultAdminLogin();
```

Check out all the examples in `/path/to/frodo-lib/examples`.

## Recording and replaying HTTP traffic

frodo-lib can record the HTTP traffic it produces against a real environment and replay it later with no network access. frodo-cli runs its whole end-to-end test suite this way, and any tool built on frodo-lib can do the same: set `FRODO_MOCK=record` to record and `FRODO_MOCK=1` to replay.

The published package does not contain record and replay. A tool that records or replays installs three packages next to the library, usually as development dependencies; without them a process that sets `FRODO_MOCK` sends nothing and every request fails:

```console
npm install --save-dev @pollyjs/core@6 @pollyjs/adapter-node-http@6 @pollyjs/persister-fs@6
```

See the [record and replay developer guide](https://github.com/rockcarver/frodo-lib/blob/main/RECORD_REPLAY.md) for how to record and replay, where recordings are stored, how login is shared between runs, and how secrets and expiration are handled.

## Library API docs

[Latest library API docs](https://rockcarver.github.io/frodo-lib/)

## Feature requests

Please use the repository's [issues](https://github.com/rockcarver/frodo-lib/issues) to request new features/enhancements or report bugs/issues.

## Contributing

If you would like to contribute to frodo, please refer to the [contributing instructions](https://github.com/rockcarver/frodo-lib/blob/main/CONTRIBUTE.md).

## Maintaining

If you are a maintainer of this repository, please refer to the [pipeline and release process instructions](https://github.com/rockcarver/frodo-lib/blob/main/PIPELINE.md), the [build environment documentation](https://github.com/rockcarver/frodo-lib/blob/main/BUILD-ENV.md) (toolchain, bundler details, dependency policy), and the [migration guide](https://github.com/rockcarver/frodo-lib/blob/main/MIGRATION.md) (breaking changes per major — keep it updated when removing or deprecating public functions).
