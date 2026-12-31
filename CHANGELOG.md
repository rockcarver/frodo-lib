# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

For a per-major summary of breaking changes and how to migrate, see the
[Migration Guide](MIGRATION.md).

## Unreleased

## [v5.0.0] - 2026-12-31

### Security
- Updated proxy agent packages to the latest patches: `agent-base` 9.0.1, `http-proxy-agent` 9.1.1, `https-proxy-agent` 9.1.2, and `proxy-agent-negotiate` 1.1.1, improving security and stability. (#1554)
- Connection profiles on PingOne Advanced Identity Cloud now refuse to store credentials for an upper environment if the master key is stored locally, preventing local storage of sensitive credentials. (#1542)
- Security checks for account lockout, PKCE enforcement, and HS256 access token signing are now available and can be applied or reverted on Cloud tenants. The `authn.lockout-disabled` check confirms that reverting does not unlock already locked accounts. PKCE enforcement now writes `"true"` to the OAuth2 provider. (#1547)
- Security mitigations now accurately indicate "assisted" only for changes the library can perform. Previously, some checks incorrectly requested user approval for changes that could not be made automatically. (#1546)
- Security checks for account lockout, PKCE enforcement, and HS256 access token signing can now be applied and reverted on Cloud tenants. (#1547)

## [v5.0.0-112] - 2026-12-31

### Fixed
- Addressed an issue where a write operation would incorrectly succeed when the API returned a status 200 with an unexpected body, such as a proxy's login page. The `attachWriteAnswerGuard` now ensures that only valid responses are accepted. (#1553)
- Resolved a problem where pushing a service file with more than 500 configurations would hang indefinitely. This was due to the HTTP agent's handling of `maxSockets`, which has been corrected to ensure all requests are processed. (#1552)

### Security
- Updated proxy agent packages to their latest patches, including `agent-base` 9.0.1, `http-proxy-agent` 9.1.1, `https-proxy-agent` 9.1.2, and `proxy-agent-negotiate` 1.1.1. These updates enhance security and stability. (#1554)

## [v5.0.0-111] - 2026-12-31

### Fixed
- Resolved issues with browser and device login on current ForgeOps. Authorization and device code requests now include a `nonce` when requesting `openid`. Additionally, browser or device logins, as well as reused browser sessions, now set the default realm of the deployment type to prevent crashes. On Cloud, commands without a realm argument default to `alpha` after such logins. (#1550)

## [v5.0.0-110] - 2026-12-30

### Fixed
- Corrected the detection of X25519 and X448 algorithms for ID token encryption and client-side tokens by allowing client overrides. This resolves post-quantum detection issues based on Ping Identity's documentation. (#1548)

### Security
- Introduced security checks for account lockout, PKCE enforcement, and HS256 access token signing. These checks can be applied and reverted on a Cloud tenant. The `authn.lockout-disabled` check includes a confirmation that a revert does not unlock already locked accounts. The `oauth2.pkce-not-enforced` check involves a writer for the OAuth2 provider, changing the condition from `"false"` to `"true"`. (#1547)
- Updated the library to only indicate "assisted" for security mitigations that it can actually perform. Previously, 13 bundled security checks incorrectly indicated assistance due to the presence of scripts, leading to unnecessary user approvals. Now, the library accurately reflects its capabilities in `checks.load`, findings, plans, and MCP results. (#1546)

## [v5.0.0-109] - 2026-12-30

### Fixed
- Enhanced the reading of private JSON Web Keys by supporting base64 encoding and improved text handling for key members. This update ensures that symmetric keys (`k` of `"kty":"oct"`) and RSA key primes (`oth`) are correctly processed, even when quotes are escaped. This change improves compatibility with various text formats used in logs and recordings. (#1545)

## [v5.0.0-108] - 2026-12-30

### Fixed
- Corrected the handling of post-quantum keys by ensuring the private part of a JSON Web Key written as text is read correctly. This fix addresses the issue where the `priv` member was not recognized, aligning with RFC 9964 specifications. (#1543)
- Resolved an issue where a raw `TypeError` was thrown for invalid security policies. The system now throws a `FrodoError: Invalid security policy`, improving error clarity. (#1541)
- Updated the logic to correctly identify non-Cloud hosts by ensuring only a 404 response from the environment info endpoint indicates a non-Cloud host. (commit 9158833e4)

### Security
- Connection profiles on PingOne Advanced Identity Cloud no longer accept credentials for an upper environment when the master key that encrypts them is stored locally. This change enhances security by preventing local storage of sensitive credentials. (#1542)

## [v5.0.0-107] - 2026-12-30

### Removed
- The record and replay packages (`@pollyjs/core`, `@pollyjs/adapter-node-http`, `@pollyjs/persister-fs`) are no longer bundled into the published package. They remain as development dependencies and are loaded dynamically only when `FRODO_MOCK` is set. If they cannot be loaded, requests are refused with a message indicating the necessary installation, ensuring no data is sent unintentionally (#1467).

## [v5.0.0-106] - 2026-12-30

### Added
- Introduced default gateway scopes for service accounts, specifically `fr:idc:gateway:*`, to enhance scope management when saving connections. This ensures that service accounts have necessary permissions by default (#1540).

### Fixed
- Resolved an issue where saving a connection failed to request the default scopes of its service account, which could lead to insufficient permissions errors. The save operation now correctly asks for these default scopes again, ensuring proper access rights are maintained (#1540).

## [v5.0.0-105] - 2026-12-29

### Added
- Introduced new mitigation strategies named `assisted` and `manual`. The previous strategies `guarded` and `automatic` are no longer available. This change affects types, bundled check files, results, tests, and documentation. The catalogue version is updated to `2026-12-29` (#1537).

### Fixed
- Corrected the merging of partial security policies to ensure consistent behavior across different paths. Previously, policies with only differing values were misread as complete policies, causing incorrect status reports for checks (#1535).

## [v5.0.0-104] - 2026-12-28

### Added
- Introduced the ability to send the Direct Configuration Control header with requests to static configuration, allowing session-specific configuration changes using `state.setDirectConfigurationControl(true)` (#1529).

### Fixed
- Resolved an issue where no user login occurred on the second environment during a secret export or import if the run did not allow one (#1534).
- Corrected the behavior where a sign-in would incorrectly save values provided only by environment variables, preventing unintended persistence across runs (#1533).
- Ensured that a missing service account key remains unset, avoiding the creation of an empty object when `undefined` or `null` is encountered (#1533).
- Fixed the issue where settings of a connection profile were incorrectly retained across different hosts, ensuring each profile maintains its distinct settings (#1532).
- Addressed a problem where header overrides of a connection profile were incorrectly applied to other profiles, ensuring headers are specific to their respective hosts (#1531).
- Prevented the saving of header overrides from environment variables into connection profiles, ensuring they are not persistently applied across runs (#1530).

## [v5.0.0-103] - 2026-12-28

### Added
- Introduced a dedicated module for handling software publishers, `frodo.oauth2oidc.publisher`, separating it from generic agent functions. This aligns with the handling of trusted JWT issuers, CIMD profiles, and AI agents (#1526).
- `pullJourneys` and `pushJourneys` are now stable features as of version 5.0.0, removing their previous experimental status. Corresponding `frodo-cli` commands (`config pull|push journeys`, and the journeys steps of `pull all` and `all-static`) are also stable (#1527).

### Removed
- Removed the software publisher export template from being offered to MCP callers, ensuring correct functionality (#1526).

## [v5.0.0-102] - 2026-12-28

### Added
- Introduced variables for the secrets of a raw configuration, allowing for more flexible secret management (#1520).

### Changed
- Diagnosis and repair texts for the `aiagent` feature now use "uninstalled" instead of "not installed" to align with `frodo-cli` terminology (#1519).

### Fixed
- Corrected the handling of secret labels for OAuth2 clients. A confidential client with a Secret Label Identifier now correctly sources its secret from the realm's secret mapping, avoiding unnecessary variable creation and push refusals (#1521).
- Resolved an issue where secret mappings that were refused were not properly reported. Now, each refused mapping is named by its secret label, and the store is not reported as imported if any mapping is refused (#1523).
- Adjusted the handling of SAML provider secrets to ensure that all secrets are written as variables during pull operations, aligning with other dynamic configuration secrets (#1522).
- Fixed an issue where encrypted secrets of an export (`$frodoSecret`) were not correctly bound to their original location, ensuring that imports only open them in the correct context (#1518).

### Security
- The `frodo.security.mitigate.revert` function now restores only what a mitigation could have journaled, improving the accuracy of state restoration (#1520).

## [v5.0.0-101] - 2026-12-27

### Changed
- OAuth2 clients that do not use a client secret for authentication no longer have a `userpassword` variable set during pull and push operations. This prevents failures for clients using `private_key_jwt` or certificates (#1516).
- Service accounts with only the `fr:idc:feature:read` scope can now successfully read environment features. Previously, the library failed to request the correct scope, resulting in features being reported as `not-applicable` (#1515).

### Removed
- Removed the old service account feature check, including the deprecated `frodo.cloud.serviceAccount.isServiceAccountsFeatureAvailable` and related methods. This streamlines feature availability checks and removes unused code paths (#1514).

## [v5.0.0-100] - 2026-12-27

### Added
- Introduced the capability to manage OAuth2 clients as a file set, with client secrets handled as variables. This includes the use of `APP_<REALM>_<CLIENT ID>_CLIENT_SECRET` and `APP_<REALM>_<CLIENT ID>_JWKSET` variables, and supports reading clients page by page (#1506).
- Enabled journeys to be configured as "inner tree only" or "disabled," with the ability to revert these settings. This feature is applicable to specific journey checks on Cloud tenants only (#1513).

### Fixed
- Corrected the naming of key set variables for OAuth2 clients, ensuring they are named after the realm and client ID for consistency and clarity (commit 93e1ac3e0, 1a210ec1f, 48549343d).

### Security
- Enhanced journey security by allowing configurations to be set to "inner tree only" or "disabled," providing more control over security settings for specific journey checks (#1513).

## [v5.0.0-99] - 2026-12-27

### Fixed
- Resolved issues with export and import of request forms and request types, ensuring dependencies are correctly handled and imports are supported for force imports (#1510, #1338).
- Corrected the import process to ensure that request forms are found by their categories, even after failed assignments (#1510).

### Security
- Introduced a journey writer with three levels for journey checks, enhancing the security framework. This feature remains experimental and is not yet active (#1509).
- Implemented a gate for security changes based on deployment type, providing additional safety steps for applying security mitigations. This feature is also experimental (#1508).
- Enhanced security by gating changes based on deployment type, providing a more robust framework for applying security mitigations (#1508).

## [v5.0.0-98] - 2026-12-27

### Added
- Post-quantum TLS can now be required using `state.setRequirePqc(true)`, `getRequirePqc()`, or the `FRODO_REQUIRE_PQC` environment variable. This enforces TLS 1.3 with the hybrid group X25519MLKEM768 (#1492).

### Changed
- The exports of the facade now encrypt secrets, and imports decrypt them, ensuring that secrets are not written in the clear (#1493).

### Fixed
- Corrected the exact ESV alias match and validation with a profile, addressing issues with browser-login notes (commit c9b3ae99e).
- Resolved issues with post-quantum key handling, ensuring private members are hidden and requirements are met (commit 088d44e31).
- Fixed the encryption of secrets in sections of different shapes, ensuring they are encrypted in place (commit 31ed856a4).
- Addressed a field check issue in partial updates, ensuring fields without members are excluded from checks (commit 7b1a40a56).

### Security
- Introduced security profiles to manage checks, fixed risks, policy values, and dates. Profiles include `nist` and `pqc-strict`, with varying risk levels over time (#1494).
- Implemented security checks for published keys, SAML 2.0 entities, and secret mappings. These features extend the security framework while remaining experimental (#1504).
- Added a security check for secret mappings to a missing ESV secret, which can cause HTTP 500 errors when accessing published keys (#1507).
- Exports now encrypt secrets with Frodo's key, and imports decrypt them, enhancing security during data transfer (#1493).
- Enhanced security by implementing checks for expired and expiring Cloud Environment certificates (#1494).
- Improved security by ensuring that no MCP runtime calls encrypt or open secrets of an export (#1493).

## [v5.0.0-97] - 2026-12-26

### Changed
- Pulls and pushes now handle secrets consistently by replacing them with variables, following a unified rule across all configuration types (#1490, #1489).
- The handling of escaped values in pushes has been aligned with imports, ensuring that JSON string content is read as escaped, while other values are taken literally (#1491).

### Fixed
- Corrected the handling of escaped values in pushes to match the behavior of imports, ensuring consistent processing of placeholder values (#1491).
- The key of the single sign-on for a SAML application is now correctly identified as an ID rather than a secret, improving metadata accuracy (commit da1d18014).
- The rule for secrets now reads only the data an object holds itself, improving the accuracy of secret handling (commit 2c7c2e163).
- Enhanced the naming of variables for list entries to ensure they are distinct and identifiable (commit 3e4c7b58d).
- Improved the handling of secrets in the pull rule and result mask for nodes and services, ensuring comprehensive secret management (commit 6ed26d707).

### Security
- Pull operations for various configuration types now replace secrets with variables, enhancing security and consistency. This applies to applications, AI agents, CIMD profiles, software publishers, trusted JWT issuers, telemetry exporters, connector servers, IDM authentication, service objects, SAML providers, remote proxies, and connector definitions (#1490, #1489).
- Secrets in MCP results and security reports are now masked, and they are retained securely on writes, preventing unauthorized access (#1487).

## [v5.0.0-96] - 2026-12-26

### Changed
- Enhanced secret management by consolidating secret definitions into a single module, `src/utils/secrets`, which now handles secret names, shapes, places, and path exceptions. This module is publicly available as `frodo.utils.secrets` (#1486).
- Improved handling of credentials by ensuring they are excluded from output and recordings. This includes preventing the exchange of a chosen sign-in for another credential and keeping user information from hosts out of token caches and error messages (#1484).
- Updated the handling of sub-realms to address them by their path during pulls and pushes, ensuring consistent theme function behavior across realms (#1474).

### Fixed
- Resolved multiple data bugs affecting push, import, and export paths, addressing issues where operations could fail or produce incorrect results (#1485).
- Corrected the reading and naming of placeholder values to align with file-set push operations, ensuring consistent behavior across import paths (#1485).
- Ensured that all secrets, including tokens, session values, passwords, client secrets, API keys, and private keys, are excluded from recordings and debug output (#1482).
- Fixed the handling of SAML2 metadata to reject entries with incorrect entity IDs, ensuring accurate metadata processing (#1485).
- Addressed issues with journey node readability by naming unreadable nodes and removing flaky tests from the pipeline (#1479).
- Improved the handling of escaped placeholder values, ensuring they are correctly read and written in both directions (#1485).
- Ensured that credentials are not included in pushed files and remain securely on their own server (#1484).

## [v5.0.0-95] - 2026-12-25

### Added
- Published license notices for bundled code, including `THIRD-PARTY-NOTICES.txt` with details on third-party packages used in the distribution. This ensures compliance with licensing requirements (#1461).

### Security
- Enhanced security findings for journeys by listing up to four additional unguarded paths, providing a more comprehensive view of potential security issues (#1471).
- Improved recording security by ensuring that tokens, session values, and passwords are not included in any recordings. This applies to headers, cookies, URLs, and request/response bodies, including compressed data (#1473).
- Optimized the `frodo.security.find` function to avoid unnecessary requests for listing every journey node in a realm, significantly improving performance in large realms (#1472).

## [v5.0.0-94] - 2026-12-25

### Fixed
- Ensured the Identity Governance status remains unknown unless explicitly determined during a login, preventing incorrect status assumptions and related deletion issues (#1468).
- Corrected delete-by-id operations to ensure the ID is accurately addressed in the request path, avoiding unintended interpretations of special characters like slashes or query markers (#1469).
- Enhanced error handling by redacting sensitive information in error messages, ensuring that secret data is not exposed in logs or error outputs (#1466).

## [v5.0.0-93] - 2026-12-24

### Added
- Introduced `frodo.idm.connector.deleteConnectorServer(serverName, options?)` to delete a connector server, mirroring the command line's delete process with the same request sequence (read, write, read) (#1453).
- Enabled selection by name in file-set pull and push operations for additional types: organization privileges, secret mappings, remote proxies, connector definitions, connector mappings, and managed objects. This uses `select?: ObjectSelector` (`{ id }`, `{ name }`, or `{ prefixes }`) as an optional parameter (#1454).

### Removed
- Removed support for proxy auto-config (PAC) scripts. Proxy settings naming a PAC script are now refused, and related packages are no longer included. All other proxy settings remain unchanged (#1462).

### Fixed
- Corrected handling of unknown Identity Governance status in connection profiles, ensuring it remains unknown until explicitly determined (#1464).
- Bulk delete operations now preserve built-in IDM configurations and refuse IDs that do not match the intended targets. The functions `frodo.idm.config.deleteConfigEntities`, `frodo.idm.config.deleteConfigEntitiesByType`, and `frodo.email.template.deleteEmailTemplates` now include an `includeBuiltIns` argument to control this behavior (#1452).

### Security
- Security checks now link directly to documentation pages instead of console routes, providing more stable and actionable guidance (#1456).
- Updated `basic-ftp` dependency from version 6.2.1 to 6.2.6 to address security vulnerabilities GHSA-5pm8-86m8-9m6r and GHSA-7v6x-2p2j-9w2m. This update is bundled into `dist/index.mjs` and affects frodo-cli (#1455).

## [v5.0.0-92] - 2026-12-24

### Added
- Introduced `frodo.config.getSupportedConfigTypes()` to list configuration types that can be pulled to or pushed from a file set. This includes details like `key`, `scope`, `isStatic`, `deployments`, `exportOrder`, `importOrder`, and `needsInput`, allowing frodo-cli to derive the list and order for operations like `config pull all` and `push all-static` directly from the library (#1451, commit bf51a2614).
- Enhanced file-set operations by allowing selection by name for six additional types: custom nodes, endpoints, schedules, locales, internal roles, and email templates. This feature uses an optional `select` (`ObjectSelector`: `{ id }`, `{ name }`, or `{ prefixes }`), enabling frodo-cli to specify an object without manually narrowing file sets (#1450, commit 8f119966d).

## [v5.0.0-91] - 2026-12-24

### Fixed
- Resolved an issue in Identity Management config pushes where placeholders were filled multiple times. Placeholders are now filled once during file reading, ensuring consistent and correct data import (#1445).

### Security
- Enhanced file-set pulls to recognize additional member names as secrets, improving security by masking private key sets and other sensitive data. This update includes 22 new secret member names such as `proxyPassword`, `httpProxyPassword`, and `trustStorePassword` (#1448).

## [v5.0.0-90] - 2026-12-24

### Added
- Introduced the ability to push applications from a library file set using `frodo.app.pushApplicationsConfig(reader, realm?, select?, realmOrder?)`, supporting the type `applications` in the file-set registry (#1441).

### Fixed
- Unified request and response body masking to ensure consistent output across request layers and error messages (#1437).
- Enhanced placeholder handling in file-set pushes to support any value, including IDs, without requiring quotes, aligning with previous variable push rules (#1436).

### Security
- Enhanced security baseline functionality to identify new paths to success in journey findings, improving the experimental `frodo.security` scan and baseline comparison (#1438).

## [v5.0.0-89] - 2026-12-24

### Added
- Added the ability to pull and push ESV secrets as a library file set using `frodo.cloud.secret.pullSecretsConfig(select?, activeOnly?)`, `pushSecretsConfig(reader, select?, prune?)`, and `findSecretsConfigVersionsToPrune(reader, select?)`. This feature supports the type `secrets` in the file-set registry, applicable globally and for Cloud only (#1434).

### Security
- Implemented security checks that identify which journey paths are open and what data they access. This enhancement provides essential data for future security comparisons, although it is not yet utilized by any feature (#1433).

## [v5.0.0-88] - 2026-12-23

### Added
- Introduced `frodo.app.pullApplicationsConfig(realm?, select?)` to pull applications as a library file set. This feature organizes applications into folders per application under `realms/<realm folder>/applications/<name>/`, including files like `application.json`, `oauth2-client.json`, `saml/idp.json`, `saml/sp.json`, `connector.json`, and mappings. This addition enhances application management and integration (#1426).

### Fixed
- Improved `frodo.cloud.variable.pushVariablesConfig` to support placeholders anywhere in a file, including unquoted whole values and within `_id` fields. Additionally, files with names ending in `.json` are now correctly recognized regardless of letter case, restoring functionality previously available in the command line (#1430).

## [v5.0.0-87] - 2026-12-23

### Added
- Introduced the ability to split and merge ESV secrets as a library file set. This feature includes new methods `splitSecretsConfig` and `mergeSecretsConfig`, which facilitate handling secrets with placeholders for values. These methods are exported from the module only and enhance the management of ESV secrets (#1425).

### Fixed
- Resolved an issue in `frodo.security` where an Email Suspend node was not counted as a journey gate when its link was bound to the account by value. Now, such a node is recognized as a gate when the account is looked up by the same attribute the node mails (#1420).

## [v5.0.0-86] - 2026-12-23

### Added
- Added support for pulling and pushing service objects as a library file set. This includes new methods `pullServiceObjectsConfig(select)` and `pushServiceObjectsConfig(reader)` in `frodo.idm.managed`, enhancing configuration management capabilities (#1424).
- Introduced functionality to pull and push IGA workflows as a library file set, centralizing logic previously managed by frodo-cli commands (#1419).

## [v5.0.0-85] - 2026-12-23

### Added
- Added support for pulling and pushing authorization policy sets as a library file set, centralizing logic previously managed by frodo-cli commands (#1417).
- Introduced the ability to pull and push SAML2 providers as a library file set, integrating configuration management into the library (#1416).
- Implemented `frodo.utils.fillFileSetPlaceholders(content, { keySets? })`, allowing placeholders in file text to be filled as they are during file-set pushes without making any requests (#1421).

## [v5.0.0-84] - 2026-12-23

### Added
- Introduced the ability to pull and push telemetry log exporters as a library file set, centralizing logic previously managed by frodo-cli commands (#1411).
- Added support for pulling and pushing SAML circles of trust as a library file set, integrating configuration management into the library (#1409).
- Enabled pulling and pushing of variables as a library file set, consolidating ESV variable management within the library (#1406).

### Fixed
- Corrected the handling of placeholder values within JSON strings during file set pushes. Previously, unescaped placeholders could cause errors or unintended changes (#1412).

### Security
- Implemented security capabilities on MCP, including `security.find`, `security.checks.status`, and `security.checks.load`, which are now available as read-only operations (#1404).

## [v5.0.0-83] - 2026-12-22

### Added
- Implemented validation to refuse IDs containing a question mark, semicolon, or leading blank in by-name deletes, internal role functions, and service functions, ensuring ID integrity (#1391).

### Removed
- Removed user information from host URLs in security reports, export files, and login results to prevent sensitive data exposure (#1396).
- Removed per-object result callbacks from file-set push operations to streamline processing and avoid unnecessary callbacks (#1401).

### Fixed
- Expanded the list of recognized member names for secrets in file-set pulls to include `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey`, and `token`, enhancing secret management (#1393).
- Prevented repair attempts on writes to objects that only contain their ID and type when AM responds with "Invalid attribute specified" errors (#1394).
- Ensured that all IDs are read before any deletions occur in `delete-all` operations for managed objects, preventing unintended skips due to pagination (#1389).

## [v5.0.0-82] - 2026-12-21

### Fixed
- Resolved an issue where a request through a proxy would not correctly receive its socket upon completing the TLS handshake. This fix ensures proper socket assignment for CONNECT proxies and HTTPS sockets provided by SOCKS proxies and PAC files (#1379).
- Addressed minor findings from the reviews of `find` and `scoped-read`, enhancing the reliability of these operations (#1377).

## [v5.0.0-81] - 2026-12-19

### Added
- Added a check script, template, and folder test for MCP skills, facilitating pre-pull request validation of skill contributions (#1361).

### Changed
- Node type versions are now explicitly required at the API level, removing the default version assignment. This prepares for future updates without altering current behavior (#1367).

### Fixed
- Corrected the scoped journeys read by the longest chain of journeys, ensuring completeness of findings (#1366).

### Security
- Introduced `frodo.security.find(id, options)`, allowing retrieval of a security finding by its ID, reading only the necessary data. This feature is experimental (#1365).
- Enabled reading of the journeys security source for specified journeys only, optimizing data retrieval (#1362).
- Improved the console route output for bundled security checks, clarifying navigation paths in `frodo security describe` (#1360).

## [v5.0.0-80] - 2026-12-18

### Changed
- Renamed MCP catalog entries from "skill" to "capability". This affects the public API: `frodo_find_skills` and `frodo_describe_skill` are now `frodo_find_capabilities` and `frodo_describe_capability`. Similarly, `skillId` and `skillIdPrefix` are now `capabilityId` and `capabilityIdPrefix`, and the find result array `skills` is now `capabilities` (#1353).

### Security
- Security checks now require `mitigation` to be a list of levels, rejecting single-object mitigations. This enforces a structured approach to security mitigations, enhancing clarity and consistency (#1352, #1351).

## [v5.0.0-79] - 2026-12-18

### Added
- Introduced a unified facade to list and install features from both IDM and environment frameworks. This enhancement allows developers to manage features across different frameworks more efficiently through a single interface (#1349).
- Enabled the writing and reading of scripts in all supported languages within file sets. This update ensures that scripts, regardless of language, are correctly handled and can be pushed from files, addressing previous limitations with non-JavaScript scripts (#1348).
- Added an option to disable validation in `pushJourneys`. Developers can now opt-out of journey validation by setting the `validate` option to false, providing more flexibility in managing journey deployments (#1347).

### Security
- Enhanced security findings to list mitigations as a series of plans, each with a defined level. This change provides a more detailed view of security mitigations, facilitating better planning and execution (#1350).
- Security baseline records now match findings by identity, using the finding ID merely as a handle. This change refines how baselines are associated with findings, focusing on identity attributes rather than IDs (#1345).

## [v5.0.0-78] - 2026-12-17

### Added
- Introduced the ability to select a journey and follow its dependencies in `pullJourneys` and `pushJourneys`. The default behavior now includes a `dependencies` argument with a default value of `['journeys', 'scripts']`, enhancing the functionality by automatically handling dependencies (#1341).

### Security
- Added a components selector and optional realm for security scans. This feature allows naming the components covered by a scan and introduces the Identity Management (IdM) access source, although no checks currently utilize this source (#1340).

## [v5.0.0-77] - 2026-12-17

### Added
- Added support for pulling and pushing journeys as file sets, enabling the reading and writing of journey configurations with `frodo.authn.journey.pullJourneys(realm?)` and `frodo.authn.journey.pushJourneys(realm?)` (#1334).
- Implemented object selection in the pull and push operations for themes, services, and scripts file sets. The operations now accept an optional `select` argument for specifying objects by `id`, `name`, or `prefixes`, and a `realmOrder` for specifying the order of realms (#1332, #1331).

### Fixed
- Resolved an issue where security scans incorrectly reported the Cloud root realm and inherited session services as incomplete. The scan now correctly identifies applicable and non-applicable sources, preventing false incomplete reports (#1333).

### Security
- Introduced security mitigation capabilities with methods `frodo.security.mitigate.apply` and `frodo.security.mitigate.revert`, allowing application and reversion of security mitigations for the tree cookie flag (#1330).
- Enhanced security findings by including the component in every security finding ID and enforcing baselines to include this component. Baselines created before this change are no longer compatible and must be recreated (#1337).

## [v5.0.0-76] - 2026-12-15

### Removed
- Removed additional modified properties from exports unless `keepModifiedProperties` is set. The properties `lastUpdated`, `updatedBy`, and `updatedByFullName` are now excluded by default, joining the existing list of `MODIFIED_PROPERTY_KEYS` in `src/utils/ExportFileFormatUtils.ts` (#1326).

## [v5.0.0-75] - 2026-12-14

### Added
- Exported 22 IGA types from `src/index.ts`, including skeletons, export interfaces, and options for IGA events, certification templates, glossary schema, request forms, and request types. These are type-only exports, with no runtime changes (#1325).
- Added functionality to pull and push the global CORS configuration as a file set. This includes the global service `CorsService`, its configurations, and the IDM configuration, all managed within `cors/cors-config.json` (#1309).

### Fixed
- Improved error handling in file-set operations by ensuring all errors are copied without their requests before being included in outcomes. This change affects the `withoutRequest` function in `FileSetEngine.ts` (#1313).

## [v5.0.0-74] - 2026-12-13

### Added
- Added functionality to pull and push managed objects as a file set using `frodo.idm.managed.schema.pullManagedObjectsConfig(customRelationships?)`. This feature allows developers to manage tenant configurations with one folder per type of managed object (#1307).

### Fixed
- Resolved an issue where `pushServicesConfig` would reject a service file if it contained a `nextDescendents` member as an empty list. The function now correctly handles service files with `"nextDescendents": []`, aligning with the expected file layout (#1311).

## [v5.0.0-73] - 2026-12-11

### Added
- Introduced the ability to pull and push themes and services as file sets using `frodo.theme.pullThemesConfig(realm?)`, `pushThemesConfig(reader, realm?)`, `frodo.service.pullServicesConfig(realm?)`, and `pushServicesConfig(reader, realm?)`. These functions replicate the logic of frodo-cli's config-manager commands for themes and services (#1306).
- Added functionality to pull and push scripts as a file set with `frodo.script.pullScriptsConfig(realm?)` and `pushScriptsConfig(reader, realm?)`. This mirrors the frodo-cli's config-manager commands for scripts (#1304).

### Security
- Implemented a security mitigation planning feature with `frodo.security.mitigate.plan(findings, options)`. This allows for planning mitigations on live data without writing changes to a tenant (#1305).

## [v5.0.0-72] - 2026-12-10

### Added
- Added the `largeResultHint` descriptor field and a top-level `warnings` entry to MCP results. These additions provide optional metadata about the request, helping users understand result limitations and warnings (#1300).
- Enhanced the MCP capability layer to make managed object definitions findable and clarify MCP limits. This improvement aids in capability searches and error message clarity (#1296).

### Fixed
- Corrected the MCP capability parameters to align with library signatures, resolving issues where required arguments were incorrectly marked, leading to runtime errors (#1299).
- Fixed updates to relationship and flat schema properties to ensure changes affect only the specified fields, enhancing precision in property updates (#1294, #1293).
- Adjusted `setSchemaProperty` to modify the type's required list only when the `required` attribute is a boolean, preventing unintended modifications to required lists (#1292).

### Security
- Introduced journey gating checks to `frodo security`, including nine checks for the `journeys` source. This enhancement allows for analysis of realm journeys to determine session issuance capabilities (#1298).

## [v5.0.0-71] - 2026-12-09

### Added
- Enabled pulling and pushing of connector definitions, remote proxies, and connector mappings as file sets. This enhancement adds three configuration types to the file-set registry, allowing users to manage them more flexibly (#1277).
- Implemented a feature to check Environment Specific Variables (ESVs) that an object names before a file-set push writes it, ensuring that the tenant holds the ESV before proceeding (#1282).
- Added functionality to pull only the named email templates using a `select` option, optimizing the retrieval process by fetching only specified templates (#1279).

### Fixed
- Resolved an issue where a baseline record with an unknown status or missing acknowledgement was incorrectly processed, ensuring proper validation (#1283).
- Addressed a bug where a template, subject ID, and title were improperly handled in reports, now bounding and masking these inputs correctly (#1283).
- Corrected the handling of layers without a JSON form, now reading them as non-object layers (#1283).
- Fixed an issue where the request was included in the error of a failing reader during file-set pushes, preventing sensitive information from being exposed (#1280).

### Security
- Introduced read-only security scanning foundations, including a declarative security catalogue, evaluator, mitigation-plan interpreter, source adapters, and realm-scoped scanning under `frodo.security`. This feature is experimental and includes catalogue author validation, inline mitigation simulation, coverage reporting, fingerprinted findings, collision handling, and scoped baseline comparison and acknowledgement (#1283).
- Improved security pattern processing by capping the text it runs on and masking user info in URLs (#1283).
- Ensured that the request is not included in the error of a failed write in twelve file-set pushes, enhancing security by not exposing request details in error logs (#1276).

## [v5.0.0-70] - 2026-12-08

### Added
- Added support for pulling and pushing custom nodes, email templates, endpoints, and schedules as file sets. This enhancement allows for more flexible and comprehensive configuration management (#1271).

### Fixed
- Fixed an issue where handlers would throw a `TypeError` when reading a missing field from a server response, causing the real error to be obscured. The server's response is now preserved, ensuring accurate error reporting (#1272).

## [v5.0.0-69] - 2026-12-07

### Added
- Introduced a dedicated module for handling AI agents, including functions such as `readAIAgents`, `createAIAgent`, `importAIAgents`, and `pullAiAgentsConfig`. This change isolates AI agent handling from generic agent operations, improving modularity and maintainability (#1268).
- Implemented file-set functions for managing secret mappings, organization privileges, password policies, and authentication settings. These configurations can now be pulled and pushed as file sets, enhancing configuration management flexibility (#1267).

### Fixed
- Resolved an issue where the `enabled` switch of a service entry was not correctly written during import. The `enabled` state is now preserved and accurately reflected in service entries (#1264).
- Enhanced file-set engine and placeholder code by fixing parse-error leaks, improving placeholder lookups, ensuring correct name listings, and applying case folding for comparison keys (#1265).
- Corrected the `_queryFilter` construction to escape names and IDs properly, preventing errors caused by unescaped special characters such as quotes and backslashes (#1263).
- Fixed an issue in journey imports where network errors were not retained if the tree lookup received no response. Network errors are now correctly preserved for accurate error reporting (#1262).

## [v5.0.0-68] - 2026-12-06

### Added
- New error codes `ESV_PLACEHOLDER_UNRESOLVED` and `ESV_PLACEHOLDER_UNVERIFIED` (a command line that builds against this release needs a hint for each in its `ERROR_CODE_HINTS` table; look through `originalErrors` for the code of a script writer), and the state option `allowUnresolvedEsvPlaceholders` (`state.setAllowUnresolvedEsvPlaceholders(true)`; off by default, never read from the environment), which writes the text anyway. The MCP server gives the instances that it makes for a request the setting of its own process; no tool can set it (#1254).

### Changed
- Behavior change: `createScript`, `updateScript`, `updateScriptSource` and `importScripts` (scripts), and `updateCustomNode` and `importCustomNodes` (custom nodes), now refuse a text that names an ESV placeholder (`&{esv.<name>}`, comments included) for an ESV that the tenant does not hold, with `ESV_PLACEHOLDER_UNRESOLVED`, or that cannot be checked because the ESVs of a Cloud tenant cannot be read, with `ESV_PLACEHOLDER_UNVERIFIED`. Nothing is written. Before, the text was written; the platform documentation says that a script that names an ESV that does not exist can lead to system errors (#1254).
- The ESV of a placeholder is found by the documented mapping only: each `.` of the name is a `-` of the id (`esv.a.b` is `esv-a-b`); another case, `_` or a typed `-` does not match. A secret that exists but is not allowed in placeholders is refused with `ESV_PLACEHOLDER_UNRESOLVED`. Only the `script` field is read. The list of ESVs is kept for ten seconds and forgotten by every write of a variable or a secret. A deployment without an ESV API gets a notice and the write goes on (#1254).
- `importFullConfiguration` imports custom nodes before variables and secrets, so the ids of the import data count as present until their own steps are done: a custom node is written on the promise that its ESV follows (and stays written if that import fails), while a script of a realm that names an ESV whose import failed is refused (#1254).

### Fixed
- A verbose journey import of a custom node that failed ended in a `TypeError` that hid the error of the node; the error is kept now (#1254).

## [v5.0.0-67] - 2026-12-05

### Changed
- Twelve reads that answered an empty list (or `null`) when PingOne Advanced Identity Cloud says "This operation is not available" (HTTP 403: the deployment does not offer the thing, for example the SAML2 providers, the agents or the OAuth 2.0 clients of the root realm) now throw a `FrodoError` with the new code `OPERATION_NOT_AVAILABLE`: `readSaml2ProviderStubs`, `getListOfServices`, `getFullServices`, `readAuthenticationSettings`, `readAgents`, `readAgentGroups`, `readAgentTypes`, `readOAuth2Clients`, `readOAuth2TrustedJwtIssuers`, `readOAuth2Provider`, `readSecretStores` and `readSocialIdentityProviders` (which still answers an empty list for the 403 of a service account in the root realm of a Cloud tenant). The exports skip the error as before; the functions that delete everything of such a realm (`deleteSaml2Providers`, `deleteAgents`, `deleteOAuth2Clients`, `deleteOAuth2TrustedJwtIssuers`, `deleteSocialIdentityProviders`, `deleteFullServices` and `deleteCirclesOfTrust`) now throw and delete nothing; `deleteSecretStores` still refuses first on a Cloud tenant, with its own error (#1247).

### Fixed
- Resolved an issue in `frodo.cloud.startup.checkForUpdates()` where the function incorrectly attempted to read `error.response.data.code` from a `FrodoError`, resulting in a `Cannot read properties of undefined (reading 'data')` error. The function now correctly stops its progress indicator and handles the error appropriately (#1249).

## [v5.0.0-66] - 2026-12-04

### Added
- A request path guard in the request layer, which every function, `frodo.factory`, the MCP server and `frodo shell` send through, refuses a request whose path leaves the route that the library meant (a segment `.` or `..`, a backslash, an escaped slash (the id of a CIMD profile and the type and id of a next descendent of a service keep one on purpose), a control character, a fragment, a blank at either end of the URL). Nothing is sent, no login or token refresh happens and the request is never retried; the call fails with a `FrodoError` with the new code `REQUEST_PATH_REFUSED`. There is no option to switch the check off. It replaces the per-function checks of ids in the delete, managed object and service functions (#1246).
- Added support for pulling and pushing agent families as file sets. This includes CIMD profiles, trusted JWT issuers, software publishers, agents, and AI agents, enhancing the file-set management capabilities (#1237).
- Implemented IGA scopes, providing a new module `IgaScopeApi` and facade `frodo.cloud.iga.scope` with twelve methods. This feature supports full export and import functionalities, integrating IGA scopes into the library (#1243).

### Changed
- Updated the handling of full-import role results to preserve successful imports even when built-in roles are refused. When a result callback is provided, successful imports are retained, and refusals are reported separately. Without a callback, all roles are attempted, and errors are collected and thrown after processing (#1231, #1235).

### Fixed
- A managed object type that is not one name is refused before any request and before it is compared with the managed system object types (`svcacct`, `teammember`), so that no spelling of a system type reaches one through a regular type (`x/../svcacct`, `svcacct `, `svcacc%74` and `svcacct/` are refused). The id of an object, the name of a schema property and the name of a relationship have no check of their own: the request path guard refuses a dot segment, a backslash, an escaped slash and a control character in them, and does not refuse a `/` or a `?` (#1238, #1246).
- Corrected the handling of malformed terms and conditions files during push operations. Files missing a versions list or containing malformed translations are now refused before sending, preventing potential configuration overwrites (#1229).

## [v5.0.0-65] - 2026-12-01

### Added
- `frodo.roleSystem` with `readInternalSystemRole`, `readInternalSystemRoles` and `deleteInternalSystemRole`, for the seven internal system roles that IDM defines when it first starts: `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning`. A role is one of them by its id, not by the privileges it grants (#1226).

### Changed
- No function of `frodo.role` reads, lists, exports, writes, imports or deletes an internal system role any more. The lists and exports leave the seven out, and the other functions refuse their ids before any request, also in spellings that fold onto them (other case, compatibility letters, other dashes, format characters) and an id with a blank before a `;`. A full import of an export made before this change imports the other roles and refuses the seven; without a result callback it throws one error at the end of the internal roles section (#1226).
- Raised the locked version of the development dependency `cross-spawn` to 7.1.2, which clears a critical advisory that failed the security audit of the build. It is not part of the published package (#1227).

## [v5.0.0-64] - 2026-12-01

### Added
- Pull and push of three more configuration types as file sets: the content security policies (`pullCspConfig`, `pushCspConfig` on `frodo.cloud.env`), the terms and conditions (`pullTermsAndConditionsConfig`, `pushTermsAndConditionsConfig` on `frodo.idm.config`) and the internal roles (`pullInternalRolesConfig`, `pushInternalRolesConfig` on `frodo.role`). A reference from the terms to a text file is refused when a placeholder changed it, and no message of a refused or missing text holds a reference or a path (#1223).

### Fixed
- Resolved an issue where errors from file sets with non-JSON text included sensitive placeholder values. The error messages now only include the file name and position, avoiding potential exposure of secrets (#1224).

## [v5.0.0-63] - 2026-11-30

### Changed
- Delete functions now ensure that only the object with the exact typed ID or name is deleted, preventing unintended deletions when IDs contain special characters or patterns (#1221).
- Connector server key rules have been expanded to cover more shapes, ensuring broader applicability and consistency (#1222).

### Security
- Secrets that may be in the clear are now refused in both the connector servers and IDM authentication configuration, enhancing security by preventing exposure of sensitive information (#1222).

## [v5.0.0-62] - 2026-11-30

### Fixed
- Every other `delete*` function of the `frodo` facade that puts an id into the path of a request now refuses an id that is not one name (empty, `.` or `..`, a slash, a backslash, `?`, `#`, `%`, a control character, a lone surrogate, a blank at either end, a leading `;`) before it sends any request, and throws a `FrodoError` (the delete functions of journeys excepted, see below); a refused id that a tenant lists counts as one failed item of a bulk delete. This finishes what #1217 began for the IDM configuration and services: agents, journeys, nodes, scripts, secrets, variables, certificates, IGA objects, secret stores, OAuth 2.0 clients, policies, realms, managed objects, internal roles and the other families. Not changed: the delete functions that put no id into a path (themes, static user mappings, the OAuth 2.0 provider) and those of remote proxies and CIMD profiles, which have a check of their own; the entity id that `deleteSaml2Provider` is given (a URL) and the empty id of a secret store of the type that has one store are not checked; `deleteJourney` and `deleteJourneys` do not throw, they return the status `error` for a refused journey (#1218).

## [v5.0.0-61] - 2026-11-29

### Added
- Added support for pulling and pushing the IDM authentication configuration as a file set. This feature includes the `pull`, `push`, `split`, and `merge` functions, enhancing configuration management capabilities (#1216).
- Pull and push of the connector servers as a file set (`pullConnectorServersConfig`, `pushConnectorServersConfig` on `frodo.idm.config`). A pull writes no file for the entity and reports one finding when the `key` of a remote connector server holds a secret in the clear (a reference `&{name}` or an encrypted value is accepted), because secrets are never exported in the clear (#1216).
- Enabled pulling and pushing of cookie domains as a file set, providing a streamlined approach to managing these configurations (#1216).

### Fixed
- The `delete*` functions of services, of IDM configuration entities, of connectors, of mappings and of email templates refuse an id that is not one name (empty, `.` or `..`, a slash, a backslash, `?`, `#`, `%`, a control character, a lone surrogate, a blank at either end, a leading `;`) before they send any request and throw a `FrodoError`; the other delete functions follow in 5.0.0-62 (#1217).
- Fixed the `deleteFullServices` function to ensure services are deleted sequentially, improving reliability in service removal operations (#1217).
- `deleteConnectors` with `deep` now deletes the mappings of each connector: it looked them up by the id of the connector (`provisioner.openicf/<name>`), but a mapping names a connector without the prefix, so it found none (#1217).

## [v5.0.0-60] - 2026-11-29

### Added
- Introduced support for pulling and pushing UI locales as a file set. Each locale is represented by a separate file in the `locales` directory, facilitating easier management of user interface languages (#1214).
- Enabled pulling and pushing of access, audit, UI, and e-mail provider configurations as file sets. This enhancement allows for streamlined management of these configurations, following the pattern established in previous updates (#1213).

### Fixed
- Corrected an issue where a pull of locales would be rejected if the tenant's response contained no list. This ensures that locale pulls handle empty responses gracefully (commit f67a98c77).

## [v5.0.0-59] - 2026-11-29

### Added
- Introduced a `FileSetEngine` that handles pulling and pushing lists of objects, such as locales, schedules, and endpoints. The engine now returns a `PullResult` indicating what was left out during a pull, and verifies IDs during a push. Additionally, file-set types can now declare their volume (#1207).

### Removed
- Removed the 1000-role cap in the MCP runtime for internal role capabilities, allowing full role processing (#4bd498f23).

### Fixed
- Resolved issues with paging reads in `readInternalRoles` and `queryInternalRoles`. These functions now correctly follow the paged results cookie to the end, ensuring all roles are processed. Previously, only the first 1000 roles were retrieved without notice (#1203).
- Fixed a bug where a segment with an empty part before the first `;` was incorrectly considered part of a request path. This ensures proper path segmentation (#64aba4401).
- Corrected behavior where a segment ending in a blank or consisting of a dot with a parameter was mistakenly treated as a valid request path segment (#12bdc5e50).
- Addressed an issue where a list would incorrectly accept control characters, and ensured that unreadable files are treated as failed objects (#ce626bdaa).
- Fixed a bug where a role read responded with the request's cookie, resulting in an error (#67c1ea26f).
- Ensured that `readOrganizations` terminates on a failed page and that `listOrganizationsTopDown` returns the correct results (#4881dfe02).
- Resolved an issue where a page that couldn't be read would prematurely end the paging loop for managed object functions (#b8f898f4e).
- Ensured that internal roles' read and query operations follow the paged results cookie to completion (#1855354b9).

## [v5.0.0-58] - 2026-11-28

### Fixed
- Resolved an issue in `deleteMapping` where the sync configuration was not written as stored. This fix ensures that the `syncAfter` value is preserved, null entries are dropped, and nameless entries are correctly handled (#1186).

## [v5.0.0-57] - 2026-11-27

### Added
- Implemented the capability to pull and push the KBA configuration as a file set, marking the initial use of the file-set engine for configuration types. This includes the `frodo.idm.config.pullKbaConfig()` function for reading configurations (#1162).
- Introduced a mechanism to assign a shortened name with a checksum to IDs that do not fit in a file name, ensuring consistent naming across all relevant functions in `FileSetPathUtils.ts` (#1158).
- Added support for exporting the outcome of a push operation at the package root, enhancing visibility of push results (commit 2053408ac).
- Enabled the inference of a pull as an export and a push as an import within the capability registry, streamlining configuration management processes (commit 4a3c6eed8).

### Fixed
- Corrected the behavior of file readers to ensure that non-text outputs are treated as named failures, improving error handling (commit 2b51ed2c1).
- Fixed an issue where an escaped `${` was incorrectly written without backslashes when the file contained no complete placeholder, ensuring proper escape handling (commit 0509831e0).
- Addressed a bug where the push of the KBA configuration incorrectly accepted files with mismatched IDs, reinforcing ID validation (commit 381d8cda5).
- Resolved an issue where the sanitizer incorrectly measured names, ensuring that valid names are preserved and U+007F is treated as non-text (commit 5728f0ddd).
- Improved handling of partial escapes at the end of a cut, ensuring they are removed correctly (commit be04ff720).

## [v5.0.0-56] - 2026-11-26

### Added
- Introduced file set shapes, a builder, an in-memory reader, and the engine for pulling to and pushing from a file set. This is part of the ongoing integration of config-manager file logic into the library (#1155).
- Added `assertFileSetPath` to the frodo facade, enhancing file path validation capabilities (#1155).

### Fixed
- Resolved an issue where a realm named like a member of `Object.prototype` was incorrectly treated, ensuring it is now recognized as an ordinary realm (commit 635d1f546).

## [v5.0.0-55] - 2026-11-25

### Added
- Introduced the ability to look up what still names a mapping using `frodo.idm.mapping.findMappingReferences`. This function is part of the family that includes `findConnectorReferences`, `findConnectorServerReferences`, and `findJourneyReferences` (#1151).
- Added new functions `frodo.service.deleteServiceNextDescendent` and `frodo.service.deleteServiceNextDescendents`. These allow for deleting one or all next descendents of a service while leaving the service itself intact (#1150).

### Fixed
- Corrected the behavior to skip a service only when every failure is an unavailable-service error, ensuring more accurate error handling (commit 0a7b2aa9f).
- Improved the error reporting by naming failed descendents in the order they were listed, enhancing clarity in error messages (commit 34b335fd4).
- Fixed the encoding of the path of a descendent delete and ensured that only valid names are accepted as IDs (commit 50b42a599).
- Updated the service parameter naming to `serviceId` in both types and help documentation for consistency (commit 2d812b9f5).
- Ensured that an unavailable service is skipped through the entire chain of errors, improving error management (commit 262a041c9).

## [v5.0.0-54] - 2026-11-24

### Added
- Enhanced journey validation findings to include node names as displayed in the editor, alongside their IDs. This provides additional context by showing `node`, `targetNode`, and `pageNode` fields, each containing `id`, `displayName`, `nodeType`, `nodeTypeName`, and `ambiguous` attributes. This improvement aids developers in identifying nodes more intuitively during validation processes (#1148, commit 65a7342f1).

## [v5.0.0-53] - 2026-11-24

### Added
- Implemented a retry mechanism for failed background token refreshes, ensuring a single retry and warning in case of failure. This prevents unhandled promise rejections that could terminate the process (commit 9f3233212, #1147).

### Fixed
- Resolved an issue where a refresh timer that the state no longer holds would incorrectly attempt to log in, preventing unnecessary login attempts (commit 15a088957).
- Addressed errors in the token auto-refresh timer by catching exceptions and clearing the fired timer state, enhancing stability during credential refresh operations (commit 4d249569e, #1147).

## [v5.0.0-52] - 2026-11-24

### Added
- Introduced raw config support for IGA, Logs, LogKeys, and WS-Fed APIs, including an optional API version header. This enhancement allows for more flexible configuration management and integration capabilities (#1144).
- Added functionality to identify references to a connector and a connector server. This feature aids in managing dependencies and ensuring safe deletions within `ConnectorOps` (#1143).

### Fixed
- Resolved an issue where blank lines were included between markup lines in the SAML metadata export. The export now omits these lines, ensuring consistent metadata output regardless of the number of saves (#1146).
- Fixed the API version handling in the log keys client to ensure it functions correctly with or without a bearer token (#36e6c7741).
- Restored the options form, IDM host, and AM root in the raw config, correcting previous omissions and ensuring complete configuration support (commit 1508bfb4a).

## [v5.0.0-51] - 2026-11-23

### Added
- Introduced pure functions for export file format and file name rules, enhancing modularity and testability. These functions are now part of `ExportImportUtils.ts`, which maintains its public API by wrapping these new implementations (#1138).

### Changed
- Polly, the library for recording and replaying HTTP traffic, is now loaded only when the `FRODO_MOCK` environment variable is set. This change reduces unnecessary evaluations and warnings during library loading (#1137).

### Fixed
- Resolved an issue in `frodo.utils.json.mergeDeep` where type conflicts could result in errors or dropped values. The function now handles type conflicts more gracefully and includes tests to ensure consistent behavior (#1139).

## [v5.0.0-50] - 2026-11-22

### Added
- Introduced a single ES module build, `dist/index.mjs`, which CommonJS programs can require. This simplifies the package structure by eliminating the need for separate CommonJS and ES module bundles. CommonJS programs can continue using `require('@rockcarver/frodo-lib')` without changes, as Node.js 22.12+ supports loading ES modules via `require()` (#1133).

### Changed
- The axios type patch now runs as a `prepare` script instead of a `postinstall` script, removing the install script from the published package. This change prevents unnecessary install script executions during consumer installs, enhancing package installation efficiency (#1135).

## [v5.0.0-49] - 2026-11-21

### Added
- Introduced the `frodo.authn.journey.findJourneyReferences(journeyId)` method and `JourneyReference` type. This allows developers to identify what in the realm still references a journey, aiding in cleanup and management tasks before and after journey deletions (#1125).
- Enhanced `waitForUpdate` to perform an initial check before initiating an update, improving efficiency and reliability in update operations (#1126, #1124).

### Fixed
- Resolved an issue with `importJourneys` to ensure journeys are imported in dependency order, even when inner journeys are already installed. This prevents errors during batch imports on Cloud development tenants (#1132).
- Improved the behavior of `promote` and `rollback` operations to refuse initiation if another operation is already running, ensuring consistent state management (#11651312c).
- Addressed issues with `lock` and `unlock` operations to join ongoing locks and provide clear failure reasons, enhancing operational clarity (#6f57b28d1).
- Corrected `applyUpdates` to join an ongoing restart and removed unnecessary test delays, streamlining update processes (#71cdb30e8).
- Fixed `waitForUpdate` to handle initial responses correctly and maintain functionality for callers that do not provide an answer (#e5506a424).

## [v5.0.0-48] - 2026-11-21

### Changed
- Errors are now serialized with a fixed set of fields instead of the entire request configuration. Sensitive field values are replaced, and unstructured JSON-like text is omitted with a note of its length (#1123).
- The argument contracts of 25 MCP capabilities have been updated to match their method signatures, ensuring consistency and correctness in parameter handling (#1120).
- The warning message for `cloud.log.searchEvents` no longer promises certainty when deduplication is enabled and results are below the limit (#1119).

### Fixed
- Corrected the serialization of errors to ensure sensitive information is not exposed and unstructured JSON-like text is handled appropriately (#1123).
- Updated the parameter contracts for 17 MCP capabilities and made log fetch arguments optional, resolving issues with incorrect parameter handling (#1118).
- Fixed the behavior of list and search results to correctly indicate when they are truncated, preventing misinterpretation of incomplete data as complete (#1117).
- Ensured that the `find_skills` description does not incorrectly suggest using a truncated result (#4966c57bd).
- Addressed issues with the handling of cookies, transaction IDs, and filters in log fetch operations, making them optional and improving flexibility (#33c777428).

## [v5.0.0-47] - 2026-11-16

### Added
- Introduced the ability for a state to fill placeholders from the process environment. Placeholders `${NAME}` in files read by the library (`readJsonFile` and related readers) can now be filled using environment variables, enhancing flexibility in configuration management (#1110).
- Enhanced trusted JWT issuer updates to inform the caller about which attributes were omitted during the update process. This feature provides transparency when the server refuses unknown attributes (#1111).

### Fixed
- Corrected the behavior of `updateOAuth2TrustedJwtIssuer` to ensure it only omits top-level attributes unknown to the server during retries. This fix addresses issues where retries were previously ineffective due to incorrect attribute handling (#1106).

## [v5.0.0-46] - 2026-11-15

### Added
- Introduced diagnostic capabilities for IDM features. The `frodo.cloud.idmFeature` module now includes `canDiagnoseIdmFeature(featureId): boolean`, which checks if the library can diagnose and repair a given feature, and `listDiagnosableIdmFeatures(): string[]`, which returns a list of diagnosable feature IDs. This enhancement allows users to assess feature support without requiring a request or login (#1103).

### Changed
- The Dependabot auto-merge workflow now utilizes a shared action, replacing the previous implementation with a more streamlined approach. This change ensures consistency across repositories by using the `gearsnlevers/dependabot-auto-merge-action` (#1104).

## [v5.0.0-45] - 2026-11-15

### Changed
- Improved the repair process for AI agents features. The `planIdmFeatureRepair` and `repairIdmFeature` functions now ensure that definitions are aligned with the original, preventing discrepancies in the registry. Customizations are restored only upon request, and transient 404 errors after a write operation are retried for robustness. (#1102)

## [v5.0.0-44] - 2026-11-14

### Added
- Introduced `validateCIMDProfile`, a function for offline validation of CIMD profiles. It reads a profile and returns findings with details on errors that the server would refuse on a write. This feature enhances profile validation capabilities. (#1084)

### Changed
- Adapted interactive login scopes to align with the flow and report an access profile. Browser logins now request all available scopes, including environment secrets and variables, which were previously refused. Device logins follow the same pattern with additional monitoring scopes. This change ensures comprehensive access requests for different login flows. (#1075)

### Fixed
- Resolved an issue where the migration of legacy connection profiles was unreachable. The migration process has been removed to prevent unnecessary file operations. (#1087)
- Addressed a problem in `readFeatures` where a refused read operation returned an empty list. Now, it throws a `FrodoError`, providing clearer feedback when feature lists cannot be accessed. (#1086)
- Corrected the secret store check for IDM feature diagnosis on Cloud environments, ensuring compatibility with Ping Advanced Identity Cloud. (#1079)
- Fixed the repair process to correctly delete a dangling secret mapping by its `_id`, addressing failures when mappings were created without an `_id`. (#1088)

## [v5.0.0-43] - 2026-11-13

### Changed
- `repairIdmFeature` is now classified as a critical, destructive MCP capability, restricted to the `admin` policy preset. This change ensures that only users with the highest level of access can execute this potentially disruptive operation. The classification for `planIdmFeatureRepair` and `diagnoseIdmFeature` remains unchanged. (#1070)

## [v5.0.0-42] - 2026-11-13

### Added
- Introduced `frodo.app.template`, a module that reads the application template catalog and identifies which template an application was created from. This enhancement aids in better template management and is part of the ongoing improvements to the application template system. (#1064)
- Added `planIdmFeatureRepair` and `repairIdmFeature` functions to address issues with the AI agents feature. These functions diagnose and repair the `aiagent` IDM feature, providing a comprehensive plan and execution for repairs. (#1062)
- Implemented `diagnoseIdmFeature` for read-only diagnosis of the AI agents feature. This function checks why the feature reads as not installed or is non-functional, offering insights into potential issues. (#1061)
- Enabled caching for the application template catalog, reducing unnecessary downloads and improving performance. This feature can be activated via `state.setUseTemplateCatalogCache(true)`. (#1067)

### Changed
- `frodo.mcp.resolveRequestScopedFrodo` now applies the process settings to its instance, ensuring consistent configuration management across different scopes. (#1069)

### Fixed
- Catalogs nested over 100 levels are now refused, preventing potential performance issues and ensuring data integrity. Additionally, copied fields of a template must be text, enhancing data consistency. (#1066)
- The repair process for IDM features now correctly aligns secret store types with tenant configurations, ensuring accurate feature repair and alignment. (#1065)

## [v5.0.0-41] - 2026-11-12

### Added
- `importAgentGroups`, `importConnectors`, `importRealms`, `importSites`, `importUsers`, `importUserGroups`, `importOAuth2Clients`, `importSocialIdentityProviders`, `importScriptTypes`, `importApplications`, and `importInternalRoles` now accept an optional `resultCallback` to report the outcome of each item processed. This allows for more granular error handling and logging. (#1051, #1052, #1055, #1056)

### Fixed
- `importAgentGroups` now treats a group type that responds with HTTP 501 as a failed group, aligning its behavior with other import functions. Previously, such groups were skipped without notification. (#1059)
- `importFirstApplication` and `importFirstInternalRole` facade methods now correctly import only the first item, as intended, rather than all items. This resolves the inconsistency between the facade and the underlying function behavior. (#1058)
- `exportScriptTypes` now correctly reports script types whose engine configuration or context cannot be read, preventing incomplete exports from appearing complete. (#1054)
- `importConfigEntities` now attempts to process every entity and logs skipped protected entities in the debug output, improving transparency and error reporting. (#1053)
- Fixed an issue in `createAIAgent` where agent data without an identity caused a JSON syntax error, preventing import. The function now handles such data correctly. (#1050)

## [v5.0.0-40] - 2026-11-12

### Fixed
- Ensured that the node schema cache is maintained per instance, preventing unintended sharing of schema data across instances. This resolves issues where schemas of node types and custom nodes were incorrectly shared, leading to potential data contamination. (#1049, 519067027)

## [v5.0.0-39] - 2026-11-12

### Fixed
- Resolved an issue where the managed object schema caches were shared across instances, which could lead to incorrect schema data being used. Each instance now maintains its own schema cache. (#1047)
- Fixed the handling of environment values by ensuring each state instance owns its own environment map. This prevents unintended sharing of environment variables across instances. (#1045)
- Corrected the handling of service account scopes and admin client IDs by ensuring they are maintained per instance, preventing cross-instance data contamination. (#1044)

## [v5.0.0-38] - 2026-11-12

### Added
- Introduced Log API rate limit handling. The library now surfaces the rate limit state, reports a 429 status as `LOG_API_RATE_LIMITED` with the reset time, and paces `searchEvents` requests based on `X-RateLimit-*` headers. This enhancement prevents exceeding the API's throttling limits. (#1038)
- Added a guard test for trusted JWT issuers to ensure correct migration and prevent issues related to the generic agent code. (#1040)

### Changed
- CIMD profiles and trusted JWT issuers have been moved out of the generic agent code into their own modules. This change prevents duplicate exports and error reports for these agent types. (#1040)

## [v5.0.0-37] - 2026-11-11

### Added
- Introduced the CIMD profile module, including API and operations for read, create, update, and delete, registered as `frodo.oauth2oidc.cimd`. This module supports bulk export and import with per-item `resultCallback`, and includes a risk review of trust-anchor writes. The API is stable from its first release. (#1037)
- Added support for trusted JWT issuers with per-item result callbacks on export, import, and delete operations. This feature enhances error handling and process transparency. (#1036)

### Fixed
- Corrected the handling of promises in `try` blocks across 48 async functions in the operations layer. Previously, unawaited promises could bypass `catch` blocks, leading to raw `AxiosError` instead of `FrodoError`. This fix ensures proper error wrapping and consistent error handling. (#1035)
- Resolved an issue on Windows where file locks could temporarily fail with `EPERM`. The `withFileLockSync` function now correctly waits for the lock to be available, improving reliability on Windows systems. (#1012)
- Fixed trusted JWT issuers to avoid input mutation and ensure correct documentation and public types. The module now writes each issuer once during a full import, maintaining compatibility with older file imports. (#1036)

## [v5.0.0-36] - 2026-11-11

### Added
- MCP runtime now returns partial results of bulk calls along with failed items. This enhancement allows for better error handling and reporting during bulk operations. (#1006)
- AM configuration bulk imports and exports now report per item, providing detailed feedback on each operation. This feature supports better tracking and debugging of configuration changes. (#999)
- Bulk exports and imports for policies, policy sets, resource types, secrets, variables, servers, and admin federation now report per item, enhancing transparency and error tracking. (#1000)
- `importJourneys` now reports per journey with detailed logging of skipped "not available in Cloud" answers. This improvement aids in identifying issues during journey imports. (#998)
- `importMappings`, `importRemoteProxies`, and `importEmailTemplates` now support per-item reporting via an optional `resultCallback`, improving error handling and process transparency. (#997)

### Changed
- Proxy errors now include the proxy name when a tunnel is refused or unreachable, clarifying error messages and aiding in troubleshooting. (#1001)

### Fixed
- `getResult` now correctly skips the "not available in Cloud" answer even when the function throws a raw API error, ensuring consistent behavior across different error handling scenarios. (#1011)
- `Saml2Ops` now skips the "not available in Cloud" answer when reading raw API errors, aligning its behavior with other operations. (#1010)
- `exportConfigEntities` now correctly skips entities a tenant cannot answer, addressing issues with nested error filtering. (#1005)
- Header override getters now merge into a copy of the map, preventing unintended state modifications. (#1003)
- Connections for HTTP targets through a proxy are no longer reused, ensuring correct proxy credentials are sent with each request. (#996)

### Security
- Errors from failed requests no longer include the proxy URL, enhancing security by not exposing unnecessary information. (#1002)

## [v5.0.0-35] - 2026-11-11

### Changed
- Connection profile header overrides are now stored encrypted. Previously, these values were stored in plain text within `Connections.json`. They are now encrypted using the master key, similar to other sensitive data such as passwords and API secrets. (#992)

## [v5.0.0-34] - 2026-11-11

### Added
- `state.setCurlirizeSecrets(true)` and `state.getCurlirizeSecrets()` print the real credential values in `curlirize` output. The first curl line with a real credential in a process is preceded by one warning line. The setting is never read from the environment or a profile, so the library does not persist it. (#993)

### Fixed
- `curlirize` output includes the `Authorization` and `Cookie` headers again (since 4.8.0 the credential was put on the request after the curl line was built). The value of a credential header, of a configured header override and of a credential in a request body is replaced by `<redacted>` unless `setCurlirizeSecrets(true)` is set. (#993)
- `installIdmFeature` and `validateIdmFeature` return `{ status, success, message, failures }` with the outcome stated: an install response without a `success` field is a success, and a validation that cannot install the feature is a result with `success: false` and the reasons in `failures`, not an error. (#989)
- A progress indicator without an id is ignored instead of failing. (#979)
- Agent lookups that partly fail no longer fail as a whole, and the cache of agent types is scoped by realm. (#980)

## [v5.0.0-33] - 2026-11-10

### Fixed
- The error for an MCP capability that requires the Log API key and secret now states the missing credential as a fact with a stable code, `LOG_API_CREDENTIAL_MISSING`, instead of instructing users to set `FRODO_LOG_KEY` and `FRODO_LOG_SECRET`. This aligns with the updated error handling approach. (#977)
- Journey validation now correctly reports nodes that the tenant does not have, addressing issues where journeys with non-existent nodes could not be validated. This ensures accurate validation findings without failing the entire export process. (#978)

## [v5.0.0-32] - 2026-11-09

### Added
- An export of all journeys now prints a single summary of validation findings and counts what was exported, rather than printing one line per journey with findings. This improves clarity and reduces output clutter during large exports. (#974)

### Fixed
- Login errors have been updated to state only the facts about what is missing or not supported, removing guidance on which option, command, or environment variable to use. Each error condition now carries a stable code, allowing interfaces to add their own advice. This change addresses issues with unclear error messages. (#976)

## [v5.0.0-31] - 2026-11-09

### Added
- Introduced `deleteApplicationOwnedObjects` and its variants (`...ById`, `...ByName`, and similar methods on `frodo.app`). These methods delete objects owned by an application, retain objects still named by another application, and report each object to an optional result callback. This functionality supports `config-manager delete applications` in frodo-cli (frodo-cli#1101) (#972).

## [v5.0.0-30] - 2026-11-09

### Added
- Introduced `frodo.login.logout()` and `frodo.login.dispose()` methods to end a session and dispose of an instance, respectively. These methods are not yet invoked by the library or CLI, and access tokens are not revoked (#971).

### Fixed
- Resolved an issue where a realm-overridden MCP request for a service or admin account did not find the credential in the token cache. Now, the credential is correctly retrieved from the cache in all authentication modes, preventing unnecessary logins (#970).

## [v5.0.0-29] - 2026-11-09

### Added
- Introduced the ability to enable and disable a connector, and to read and switch the status of an application. This functionality is accessible via `ConnectorOps` and `ApplicationOps`, aligning with the Admin UI capabilities for managing connectors and applications (#968).
- `ApplicationOps` now provides information on which application owns an OAuth2 client, SAML provider, connector, or mapping, enhancing application ownership insights (#967).

## [v5.0.0-28] - 2026-11-08

### Added
- `deleteMappings` now accepts an optional `resultCallback` parameter, allowing for detailed failure summaries and improved error handling in bulk operations (#952).
- Introduced `readApplicationReferences`, `readApplicationReferencesByName`, `validateApplication`, `validateApplicationByName`, and `validateApplications` functions to determine application composition and validate references (#962).
- `removeOrphanedNodes` now takes a `resultCallback` parameter, enabling per-item reporting for orphaned node removals (#961).
- `validateJourneys` can now report findings per journey while retaining results for other journeys (#961).

### Fixed
- Corrected the MCP descriptor for list or count skills to properly accept parameters, addressing issues where calls failed due to incorrect argument handling (#963).
- Resolved compilation and test loading issues in `ApplicationOps` following merges of PRs #959 and #962, ensuring compatibility and functionality (#964).
- Fixed type definitions for `ssoEntities` within `ApplicationSkeleton` to accurately reflect application data, resolving discrepancies in member, owner, and role types (#959).
- Addressed bulk export/import errors to maintain their cause and item name, and ensured that a single unreadable service does not fail the entire services export (#960).
- Improved error reporting for secret store export/import operations by ensuring failures are reported once per store by name (#960).
- Enhanced `getResult` to correctly report falsy results that are not missing, ensuring accurate result handling (#961).

## [v5.0.0-27] - 2026-11-08

### Fixed
- Resolved an issue in `deleteMappings` where specifying a connector or a managed object type resulted in deleting more mappings than intended. The operation now correctly deletes only the specified mappings, ensuring precise control over deletions (#951, commit 3deb0896c).

## [v5.0.0-26] - 2026-11-08

### Changed
- Enhanced error handling for agent reads to ensure failures other than HTTP 501 are visible, preventing incomplete data returns. Only HTTP 501 errors, indicating unsupported agent types, are skipped (#944).
- Improved `deleteMappings`, `deleteSaml2Providers`, and `exportServers` to attempt every item and report failures per item. These operations now throw a `FrodoError` containing all failed items after completion (#949, #947).
- Updated file export functions to throw a `FrodoError` when write operations fail, ensuring errors are propagated correctly and preventing false success reports (#941).
- Refined batch service operations to aggregate and report all failures after attempts, enhancing error visibility in `getFullServices` and `deleteFullServices` (#940).
- Adjusted the retry strategy to handle errors without responses, preventing TypeErrors and ensuring retries for connection issues, timeouts, and DNS failures (#934).

### Fixed
- Corrected error messages in `importJourneys` to report the actual journey name instead of "journey undefined," improving clarity in failure reports (#933).

## [v5.0.0-25] - 2026-11-07

### Added
- Enhanced `buildRemoteProxyConfiguration` to accept an optional `hostVariableId`. This ID corresponds to the ESV variable on the sending tenant that holds the receiving tenant's host name. The configuration builder now inserts a placeholder for the host in `instanceUrl`, enabling dynamic host configuration (#929).

## [v5.0.0-24] - 2026-11-07

### Added
- Support for ESV placeholders in `frodo.idm.remoteProxy` receiver URLs. The `instanceUrl` can now end with an ESV placeholder, allowing dynamic URL configurations (#928).

### Fixed
- Resolved an issue where `getState()` included a live auto-refresh timer, causing serialization errors due to circular references. The snapshot now excludes this timer, while the live timer remains accessible via `getAutoRefreshTimer()` (#925, #927).

## [v5.0.0-23] - 2026-11-06

### Fixed
- Addressed an issue where credentials lasting longer than 24.8 days could not be managed by Node's timer. The timer now handles long-lived credentials by scheduling refreshes in intervals until the remaining time fits within Node's timer limits (#924).
- Resolved regressions from version 5.0.0-22 affecting credential handling. Unreadable credentials are now reported correctly, and credentials issued shortly before a 401 error are retained (#922).

## [v5.0.0-22] - 2026-11-06

### Changed
- `getTokens()` now returns tokens for an already authenticated instance without requiring a new login. This change optimizes performance by avoiding unnecessary logins when the token cache is disabled (#920).
- Connection profiles are now written under a lock, and the master key is created exclusively, improving concurrency safety (#919).
- The token cache is now stored as one file per entry, written atomically, and never written on a cache hit. This change enhances concurrency handling and prevents data corruption (#918).

### Fixed
- Replaced a credential that the server rejected and resend the request. This fix addresses issues where credentials were prematurely invalidated by server actions such as session termination or tenant restarts (#921).

## [v5.0.0-21] - 2026-11-06

### Added
- Introduced the building blocks for setting up a remote proxy between two tenants, enabling reusable components for remote proxy configuration. This feature supports the CLI's workflow for establishing remote proxies, providing necessary library functions (#916).
- Added `frodo.idm.staticUserMapping`, a module for managing static user mappings within IDM authentication configurations. This addition allows for operations such as `readStaticUserMappings`, facilitating integration with CLI and scripts (#915).

### Fixed
- Improved remote proxy name validation by ensuring names are checked before any request is made. This fix prevents the creation of entities with invalid names that cannot be subsequently managed, and it flags tenant-bound secrets appropriately (#913).

## [v5.0.0-20] - 2026-11-05

### Added
- Introduced `frodo.createRemoteProxyView(proxyId)`, enabling access to IDM operations of another tenant through a remote proxy. This allows an instance to work with its own tenant and multiple remote ones simultaneously (#900).
- Added `frodo.idm.remoteProxy`, a module for managing remote proxy configurations of an Advanced Identity Cloud tenant. It includes operations like `readRemoteProxies`, `exportRemoteProxy`, and `createRemoteProxy` (#899).

### Fixed
- Resolved an issue where logging in could replace a working session with an empty one, causing MCP reads to fail with "Error getting tokens" when HttpOnly session cookies are enabled (#901).
- Ensured the recording tenant's host is excluded from the redirect URL of recordings, maintaining correct URL handling (commit fedd4da33).

## [v5.0.0-19] - 2026-11-04

### Added
- Warnings are now emitted for missing journey export dependencies, such as scripts, email templates, themes, social providers, and SAML entities. These warnings help identify resources referenced by nodes but missing from the export's dependency sections, although they may already exist in the target tenant (#892).
- Support for asynchronous MFA callback handlers has been added. The `CallbackHandler` now accepts `Callback | Promise<Callback>`, allowing asynchronous prompts without breaking existing synchronous handlers (#888).

### Fixed
- The `journey describe` command now correctly describes the full journey tree without prematurely stopping due to shared sub-journeys being dropped under multiple parents. This fix ensures that all sub-journeys are expanded under each parent as expected (#889).
- The export process now uses exact key matching when removing modified properties, ensuring that only the specified properties are removed (#890).

## [v5.0.0-18] - 2026-10-30

### Added
- `includeStatic` and `includeDynamic` options for `frodo.config.exportFullConfiguration()` and `importFullConfiguration()`. They choose whether a full export or import handles static configuration (what an environment promotion carries, such as journeys, scripts and themes), dynamic configuration (what changes at run time, such as OAuth2 clients, agents, policies and SAML providers), or both. Both default to `true`, so existing callers are unaffected (#853).
- `frodo.cloud.env.promotion.lockEnvironment()`, `unlockEnvironment()`, `promoteConfiguration()` and `rollbackPromotion()` can wait for the operation to finish with the new `wait`, `pollInterval` and `timeout` arguments. `readLockStatus(localLockOnly?)` can show the lock status of the current environment only, and `unlockEnvironment()` reads the promotion ID from the lock status when none is given (#849).
- `frodo.utils.sleep(ms)`, a shared helper that replaces several private copies (#849).

### Fixed
- `promoteConfiguration()` sent its request to the lock endpoint instead of the promotion endpoint, so it never promoted anything (#849).
- A dynamic-only full export (`includeStatic: false`) left out every realm-level entity, such as OAuth2 clients, agents, policies and SAML providers, because the list of realms came from the static export (#853).
- An options object without `includeStatic` and `includeDynamic` made a full import try every step, whether or not the file held that kind of entity (#853).
- A failed or timed-out promotion wait now throws a `FrodoError` that carries the original error, and a wait that ran out of time is no longer reported as a success (#849).
- Recordings now rewrite every host in URLs and in request and response headers, so a recording replays against any host (#849).

### Changed
- In the promotion API, the type `PromotionStatus` now names the status values and the former object type is `PromotionStatusResponse`; the type `LockResponse` is removed. See the [Migration Guide](MIGRATION.md) (#849).

## [v5.0.0-17] - 2026-10-30

### Added
- `readUsers()` and `countUsers()` methods now support querying with a filter and specifying attributes to return. This enhancement allows more precise user data retrieval from the AM users endpoint, accommodating scenarios where a realm contains many users and filtering is necessary to manage large datasets efficiently (#856).

## [v5.0.0-16] - 2026-10-29

### Fixed
- Corrected `getAccessTokenUrl` to retain a non-default port in the RFC7523 audience. Previously, the port appeared twice in the URL, causing incorrect URL formation. This fix ensures the URL is correctly constructed with the appropriate port (#855).

## [v5.0.0-15] - 2026-10-28

### Added
- Introduced `frodo.cloud.secret.findVersionsToPrune(secretId, keepLoaded?, keepDeactivated?)`, which performs a dry run of `pruneVersionsOfSecret`. This function identifies the secret versions that would be deleted without actually deleting them, allowing users to preview changes before execution (#847).

### Fixed
- Resolved an issue in the browser-login callback check that incorrectly rejected valid redirects due to a `state_mismatch` error on the first login attempt when no session existed on the tenant. This fix ensures the callback URL's state is correctly validated, preventing unnecessary rejections (#841).

## [v5.0.0-14] - 2026-10-26

### Fixed
- Restored the active realm after a full export or import fails, ensuring the caller's realm is correctly set even when an error occurs during the realm loop (#839).
- Fixed an issue where failed AM config requests left the active realm changed, causing subsequent operations to target the wrong realm. The realm is now restored in a `finally` block (#836).
- Resolved an issue where a single AM config entity read failure caused full exports to discard all entities. The export process now continues and reports individual failures correctly (#835).
- Improved error messaging for unresolved host names, providing clearer diagnostics when a host cannot be resolved (#826).
- Stopped requesting root realm configuration that Identity Cloud denies, reducing unnecessary failed requests during full configuration exports (#831).

## [v5.0.0-13] - 2026-10-25

### Added
- Browser login no longer requires the `--type` flag and can find the session cached for the host. It resolves the full host URL and connection settings from the saved profile that matches the host, using an alias, a unique substring, or the URL itself (#820).
- Journey validation now warns when the entry node cannot reach Success, Failure, or a static terminal node. It also reports graph and export ID inconsistencies as warnings without blocking import or export (#780).

### Changed
- The deployment-type probe now reports whether its answer is conclusive, improving clarity in deployment diagnostics (commit dcaa0fbef).

### Deprecated
- `isServiceAccountsFeatureAvailable()` is now deprecated. Consider using alternative methods for checking service account feature availability (commit 0463ba1a4).

### Fixed
- `readFeatures()` now provides a reason when no features are found, distinguishing between a failed read and a tenant without features. This resolves issues where a browser login on a working tenant appeared as a tenant without service accounts in frodo-cli (#818).
- Fixed an issue where `saveConnectionProfile()` would fail when saving an existing connection profile with its own alias. The check now skips the profile being updated (#817).
- Resolved an issue where reading the feature list and service account scopes required the AM credential. Calls to `<host>/feature` and `<host>/environment/scopes/service-accounts` now correctly respond with 200 when using the token exchanged for `fr:am:*` (#819).

## [v5.0.0-12] - 2026-10-23

### Added
- Added `.github/agentic-workflows/scope.md` for the issue gate's scope check, providing guidelines for request evaluations once the feature is active (#769).

### Removed
- **Removed every function and constant export from the package root.** The root now exports only `frodo`, `state` and `FrodoError` at runtime; all type exports remain, including the MCP types. These were exported in stable 4.12.0 without a deprecation notice, so this is a breaking change for 4.x. Use the facade instead: `frodo.mcp` (`createService`, `hydrateDiscoveryContext`, `buildCapabilityInventory`, `listProfiles`, `resolveProfileSelection`, `policyPresets`, `resolveRequestScopedFrodo`, `getRealmFromContext`), `frodo.utils.terminal` and `frodo.idm.managed.schema`. To target another instance, call the member on that instance (`frodo.createInstance({ ... }).mcp.createService()`). The unused `frodoInstance` and `frodoRoot` options were removed from the exported option types. `MIGRATION.md` lists all 59 removed names with their replacements (#771).

## [v5.0.0-11] - 2026-10-22

### Added
- Exposed terminal, schema, and MCP helpers through the Frodo facade. These capabilities are now accessible via `frodo.utils.terminal`, `frodo.idm.managed.schema`, and `frodo.mcp` members, while preserving and deprecating existing root exports (#764).
- Implemented journey validation on import to prevent structural errors. The `frodo.authn.journey.validateJourneys` function now blocks imports with dangling or inconsistent node references, ensuring integrity before execution (#745).

### Changed
- Updated the CI process to treat certain files, such as the Concierge pin and gh-aw lock cache, as non-code, preventing unnecessary test executions (#768).
- Improved the issue worker to handle enhancements correctly by not marking them as invalid if the feature is not yet implemented (#743).
- Enhanced the issue worker to detect already-fixed and cannot-reproduce issues, applying appropriate labels and closing them when necessary (#741).

### Fixed
- Resolved an issue where the PR Worker incorrectly read issue content to verify dependencies, now using label checks in activation conditions to prevent unauthorized reads (#763).
- Corrected the event-driven dependency watch to trigger on specific events, ensuring timely updates without waiting for scheduled slots (#758).
- Addressed credential leaks in connection-profile debug outputs by replacing sensitive data with an allowlist of safe fields (#747).
- Fixed the pipeline to resume correctly when the `plan-approval-required` label is removed, ensuring no workflow remains stuck (#751).
- Ensured the issue worker does not withhold readiness for issues with declared dependencies, allowing proper workflow progression (#750).

### Security
- Prevented potential credential disclosure in connection profile debug outputs by masking sensitive information (#747).

## [v5.0.0-10] - 2026-10-21

### Added
- Introduced a mechanism to track release states using `waiting-for-release` and `released` labels. This helps manage issue closure across repositories, ensuring that issues remain open until the related CLI release pins the fixed library version (#738).
- Implemented cost controls on early gates to manage resources efficiently. This includes using a light model for certain workflows, applying `skip-if-match` for specific conditions, and setting a maximum number of turns for early gates (#720).

### Changed
- Updated the issue triage process to apply labels directly instead of suggesting them. This change ensures that labels are applied consistently, allowing workflows to proceed without manual intervention (#729).
- Enhanced the workflow dispatch process to target specific issues, allowing comments and labels to be added even when no triggering issue exists (#725).

### Fixed
- Resolved an issue with configuration exports failing due to protected AIC email templates. The export process now skips these templates to prevent errors, ensuring successful configuration exports (#732).

### Security
- Updated the `markdown-it` dependency from version 14.3.2 to 14.3.3, addressing security fixes backported from version 15.0.3 (#734).

## [v5.0.0-9] - 2026-10-19

### Fixed
- The `saveJsonToFile` utility function now correctly strips the empty `meta` placeholder when `includeMeta` is `false`. This resolves a regression introduced in the previous release, ensuring that placeholder metadata is removed as expected (#714).

## [v5.0.0-8] - 2026-10-19

### Changed
- The `saveJsonToFile` utility function now only strips export metadata from the top-level `meta` property when `includeMeta` is `false`. Previously, it removed any top-level `meta` key, which could inadvertently strip important metadata from managed objects during export operations. This change addresses the issue reported in rockcarver/frodo-cli#757 and ensures that only the export metadata envelope is affected (#713).

### Removed
- Removed the `@types/uuid` devDependency. The `uuid` package now includes its own TypeScript types, making the DefinitelyTyped stub unnecessary and potentially conflicting (#706).

## [v5.0.0-7] - 2026-10-13

### Changed
- Updated GitHub Actions workflows to use the latest versions of `actions/checkout`, `actions/setup-node`, `actions/deploy-pages`, and `dependabot/fetch-metadata`, which now require Node.js version 24 as the Actions runtime. This change may affect developers using GitHub Actions for CI/CD pipelines with this library (#696, #698, #699, #697).

## [v5.0.0-6] - 2026-10-13

### Added
- Introduced `frodo.login.probeDeploymentType`, an anonymous deployment-type probe that identifies a host's deployment type without requiring credentials or a session. This feature performs two parallel POST requests to `/oauth2/authorize` using built-in admin clients, enhancing deployment diagnostics (#704).

### Changed
- Renamed `login.probe` to `login.probeDeploymentType` for clarity, aligning the public API with the internal implementation. This change affects `Authenticate.probe` and `CapabilityMetadata` (#705).

## [v5.0.0-5] - 2026-10-09

### Fixed
- Resolved vulnerabilities in development dependencies by updating `handlebars` to version 4.7.10 and addressing issues in `sprintf-js` via `argparse`. These changes mitigate critical and moderate advisories detected by `npm audit` (#693).

## [v5.0.0-4] - 2026-10-05

### Changed
- Internal changes only. This release does not introduce functional behavior changes.

## [v5.0.0-3] - 2026-10-05

### Deprecated
- The `./types/*` deep-import subpath is now formally deprecated. Refer to the migration guide for alternatives and guidance on transitioning away from these imports. (#690)

### Removed
- Removed previously deprecated functions from the `frodo.cloud.variable` module: `getVariable`, `getVariables`, `putVariable`, and `setVariableDescription`. These functions were deprecated since v2.0.0. (#690)
- Removed the journey classification functions deprecated since v4.0.0: `frodo.authn.journey.isCustomJourney`, `isPremiumJourney`, `isCloudOnlyJourney`, `getJourneyClassification`, plus the `JourneyClassificationType` type and `JourneyClassification` enum. Removed without replacement — Frodo no longer classifies journeys. (#690)
- Removed the node classification functions deprecated since v4.0.0: `frodo.authn.node.isPremiumNode`, `isCloudOnlyNode`, `isCloudExcludedNode`, `isDeprecatedNode`, `isCustomNode`, `getNodeClassification`, plus the `NodeClassificationType` type, the `NodeClassification` enum, and the internal OOTB/premium/cloud-only/cloud-excluded/deprecated node-type tables they consumed. Removed without replacement — Frodo no longer classifies nodes. (#690)

## [v5.0.0-2] - 2026-10-05

### Changed

- Internal changes only. This release does not introduce functional behavior changes.

## [v5.0.0-1] - 2026-10-05

> **Note for the 5.0.0 stable release:** entries in this section are
> cumulative — everything shipped on the 5.0.0 pre-release train and carried
> forward from the 4.x stream that is part of the 5.0.0 story. They will be
> consolidated into the `v5.0.0` entry when the stable release builds.

### Added

- Exported all data-model types from the root entry: 120 type names (66 interfaces, 54 type aliases) across 64 modules — skeletons, export/import option interfaces, and shared model types — are now importable from `@rockcarver/frodo-lib` directly, without deep-import subpaths. The root export is the supported type surface going forward; the `./types/*` subpath is deprecated and will be removed in a future major. (#687, released 4.12.0)
- Support for the `premajor` release type in the pipeline dispatch input (X.0.0-1 prerelease trains for the next major). (#688)
- A comprehensive toolchain guide (`BUILD-ENV.md`) explaining every build, lint, test, and release tool, its configuration, quirks, and maintenance history; linked from `CONTRIBUTE.md`, `PIPELINE.md`, and the README. (#676, #680)

### Changed

- Replaced the unmaintained `node-jose` with the actively maintained `jose` library behind the same API surface. (#672)
- Replaced the unmaintained `esprima`, `jwk-to-pem`, and `replaceall` with maintained or native equivalents (`acorn`, `node:crypto`, `String.replaceAll`), and dropped unused dependencies. (#671)
- Replaced the unmaintained `tsup` bundler with `tsdown`; the CJS/ESM dual build keeps the same output layout and fixes the previous CJS sucrase corruption workaround. A `postinstall` patch of axios type definitions ships as `scripts/patch-axios-types.cjs`. (#674)
- Replaced the test-only `node-forge` with `@peculiar/x509`. (#673)
- Migrated linting to ESLint 10 flat config with typescript-eslint, and switched import ordering to Prettier's sort-imports plugin; upgraded Prettier to 3.9.9 with a repo-wide reformat. (#678, #681)
- Restricted the published npm package to a 13-file allowlist (previously ~450 files). (#676)
- Updated TypeScript to 5.9. (#668)
- Updated GitHub Actions: upload-artifact, download-artifact, configure-pages, upload-pages-artifact, action-gh-release; refreshed dev dependency updates. (#654, #655, #656, #657, #658, #659, #660, #666)

### Fixed

- Broke the module-evaluation cycle between `FrodoLib` and `SecretsOps` that could crash consumers importing the library entry point. (#670)
- The release build artifact includes `scripts/patch-axios-types.cjs` so artifact-only release jobs can complete their `npm ci` postinstall step. (#682)
- Fixed the Dependabot configuration. (#653)
- Pinned `qs` to ^6.16.0 and `basic-ftp` to 6.2.1 in the dev dependency tree to resolve known advisories; production dependency trees audit clean. (#679)
- Publish the generated `types/` tree and map it under `./types/*` to restore compatibility with consumers relying on internal type imports. (#685, released 4.11.0)
- Release commits push with the org-wide `FRODO_CI_PAT` to comply with the main-branch ruleset's required status checks. (#684)

### Infrastructure (no functional changes)

- Release automation: stable `Test gate` job over the versioned Node matrix, CI on docs-only PRs, workflow auto-merge for Dependabot patch/minor PRs, branch-protection ruleset, dual npm publish (stable → `latest`, companion `-1` → `next`), npm trusted publishing with provenance. (#669, #675, #682)

### Removed

- Removed the four `frodo.cloud.variable` functions that were deprecated since v2.0.0 but overlooked in the 4.0.0 removal sweep: `getVariable`, `getVariables`, `putVariable`, `setVariableDescription`. Replacements on the same module: `readVariable`, `readVariables`, `createVariable`/`updateVariable`, `updateVariableDescription`. The raw `VariablesApi` request-layer functions are unchanged (internal primitives used by the modern operations).
- Removed the journey classification functions deprecated since v4.0.0: `frodo.authn.journey.isCustomJourney`, `isPremiumJourney`, `isCloudOnlyJourney`, `getJourneyClassification`, plus the `JourneyClassificationType` type and `JourneyClassification` enum. Removed without replacement — Frodo no longer classifies journeys.
- Removed the node classification functions deprecated since v4.0.0: `frodo.authn.node.isPremiumNode`, `isCloudOnlyNode`, `isCloudExcludedNode`, `isDeprecatedNode`, `isCustomNode`, `getNodeClassification`, plus the `NodeClassificationType` type, the `NodeClassification` enum, and the internal OOTB/premium/cloud-only/cloud-excluded/deprecated node-type tables they consumed. Removed without replacement — Frodo no longer classifies nodes.

### Removed (planned for 5.0.0 stable)

- The `./types/*` subpath export (superseded by the root type exports above).

## [v4.12.0] - 2026-10-05

### Added

- Exported all data-model types from the root entry. This change consolidates 120 type names, including skeletons, export/import option interfaces, and shared model types across 64 modules (66 interfaces and 54 type aliases), making them accessible without deep-import subpaths. This enhancement simplifies type imports for frodo-cli and other consumers building on the library's data model (#687).

## [v4.11.1] - 2026-10-04

### Changed

- Internal changes only. This release does not introduce functional behavior changes.

## [v4.11.0] - 2026-10-04

### Fixed

- Publish the generated `types/` tree and map it under `./types/*` to restore compatibility with frodo-cli, which relies on internal type imports. (#685)

### Security

- Push release commits with the org-wide `FRODO_CI_PAT` to ensure compliance with main-branch ruleset's required status checks. (#684)

## [v4.10.0] - 2026-10-04

### Added

- Added a comprehensive toolchain guide (`BUILD-ENV.md`) explaining every build, lint, test, and release tool, its configuration, quirks, and maintenance history. It is linked from `CONTRIBUTE.md`, `PIPELINE.md`, and the README. (#676, #680)
- Added a stable-named `Test gate` job over the versioned Node test matrix, so changing the matrix never requires touching required status checks on `main`. (#669)
- Added workflow auto-merge for Dependabot patch and minor PRs: arms `gh pr merge --auto --squash` when all checks pass; majors and tooling updates remain manual. (#675)
- CI now runs on docs-only PRs, so documentation changes receive required status checks. (#669)

### Changed

- Replaced the unmaintained `node-jose` with the actively maintained `jose` library behind the same API surface. (#672)
- Replaced the unmaintained `esprima`, `jwk-to-pem`, and `replaceall` with maintained or native equivalents, and dropped unused dependencies. (#671)
- Replaced the unmaintained `tsup` bundler with `tsdown`; the CJS/ESM dual build keeps the same output layout and fixes the previous CJS sucrase corruption workaround. A `postinstall` patch of axios type definitions ships as `scripts/patch-axios-types.cjs`. (#674)
- Replaced the test-only `node-forge` with `@peculiar/x509`. (#673)
- Migrated linting to ESLint 10 flat config with typescript-eslint, and switched import ordering to Prettier's sort-imports plugin; upgraded Prettier to 3.9.9 with a repo-wide reformat. (#678, #681)
- Restricted the published npm package to a 13-file allowlist (previously ~450 files); consumers use the exports map, so bundled types were dropped. (#676)
- Updated TypeScript to 5.9. (#668)
- Updated GitHub Actions: upload-artifact, download-artifact, configure-pages, upload-pages-artifact, action-gh-release; refreshed dev dependency updates. (#654, #655, #656, #657, #658, #659, #660, #666)

### Fixed

- Broke the module-evaluation cycle between `FrodoLib` and `SecretsOps` that could crash consumers importing the library entry point. (#670)
- The release build artifact now includes `scripts/patch-axios-types.cjs` so the artifact-only release jobs can complete their `npm ci` postinstall step. (#682)
- Fixed the Dependabot configuration. (#653)
- Pinned `qs` to ^6.16.0 and `basic-ftp` to 6.2.1 in the dev dependency tree to resolve known advisories; production dependency trees audit clean. (#679)

## [v4.9.4] - 2026-10-02

### Fixed

- Bulk SAML2 entity provider import (`importSaml2Providers`) now applies the extended remote provider configuration after creation, matching single provider import. Previously, remote providers imported via bulk import (including `frodo config-manager` import/push) lost their extended configuration on first import. Failed SAML2 provider imports now report both the create and the update error instead of only the update error. (#652)
- Failed SAML2 provider imports now report both the create and the update error instead of only the update error.

## [v4.9.3] - 2026-09-30

### Added

- Introduced a developer guide for record and replay functionality, detailing how to supply custom recording hosts. This guide aids developers in utilizing the record/replay support effectively. (commit 542735d0b, commit 18e5396db)

### Changed

- Enabled shared authentication cassettes for different deployment types, optimizing the login sequence in end-to-end tests. This change deduplicates the login sequence recordings across deployment types, enhancing test efficiency. (commit 397bee712)

## [v4.9.2] - 2026-09-29

### Fixed

- Normalized path separators in `snapshotResolve.js` for Windows, ensuring consistent behavior across platforms. (f2419e186)
- Self-heal master key permissions on every command execution, not just during legacy migration, to maintain secure access. (5f8beee6a)
- Restricted permissions on credential files (master key, connection profiles, token cache) to prevent unauthorized access. These files are now written with secure permissions, addressing potential vulnerabilities on multi-user systems. (a5185272b, #649)

### Security

- Improved security by restricting permissions on credential files, including the master key, connection profiles, and token cache. This change prevents unauthorized access to sensitive data on multi-user systems. (a5185272b, #649)

## [v4.9.1] - 2026-09-29

### Fixed

- Corrected the default behavior of `updateRemote()` to use `isNotFoundError` for the `notFoundCheck`, ensuring consistent error handling when resources are not found. (8e476ff68)

## [v4.9.0] - 2026-09-27

### Added

- Introduced the `forceUpdate` option to control imports/updates, ensuring updates occur only when changes are made. This applies to ESV variables/secrets, scripts, authorization policies, policy sets, and resource types. (d3daf084c, #646)

## [v4.8.6] - 2026-09-25

### Changed

- Unified `preferredCredential` to replace the overlapping `defaultCredential` and ambient `authMode` mechanisms, resolving an issue where unrelated `--save` operations could affect authentication modes. (d4c179ab3)
- Updated `logApi` credentials to inherit from root state on request-scoped instances, improving consistency in credential management. (1db5ec1f4)

### Fixed

- Resolved an issue where `/serverinfo/*` requests were incorrectly sent authenticated from authenticated instances, ensuring proper unauthenticated access. (2a3091043)
- Stabilized shared login cassette and fixed scope/authentication bugs in full-export operations, enhancing reliability in end-to-end testing scenarios. (34b01c1a6)

## [v4.8.6-1] - 2026-09-25

### Changed

- Unified `preferredCredential` to replace the overlapping `defaultCredential` and ambient `authMode` mechanisms, resolving an issue where unrelated `--save` operations could affect authentication modes. (d4c179ab3)
- Updated `logApi` credentials to inherit from root state on request-scoped instances, improving consistency in credential management. (1db5ec1f4)

### Fixed

- Resolved an issue where `/serverinfo/*` requests were incorrectly sent authenticated from authenticated instances, ensuring proper unauthenticated access. (2a3091043)
- Stabilized shared login cassette and fixed scope/authentication bugs in full-export operations, enhancing reliability in end-to-end testing scenarios. (34b01c1a6)

## [v4.8.5] - 2026-09-14

### Added

- Added `createLogTailStream()` to the Log API, a stateful, deduped wrapper around `tail()`. PingOne Advanced Identity Cloud's own tail-endpoint documentation is explicit that each subsequent call's range "starts from the last returned log entry in the previous result (inclusive)" -- the boundary event repeats by design, and the endpoint returns no unique event id to tell repeats apart with. Confirmed live that this can go beyond just that one documented boundary event, redelivering an entire earlier batch verbatim, sometimes even within one poll's own result array. `createLogTailStream()` handles this centrally so callers doing a live polling loop (e.g. an interactive follow-style view) no longer have to reimplement cookie-tracking or dedup for themselves.

- Introduced `createLogTailStream()` to the Log API, providing a stateful, deduplicated wrapper around `tail()`. This enhancement simplifies live polling loops by managing cookie-tracking and deduplication internally, addressing the issue of repeated log entries from PingOne Advanced Identity Cloud's tail-endpoint. (#645, e7432e2b1)
- Added `verifyJwtAgainstJwks` utility for verifying JWTs against JWKS from external identity providers, enhancing security and integration capabilities. (64567bff4)
- Implemented support for named, independently-addressable additional service accounts, allowing more flexible management of service account credentials. (601d0157c)
- Added bearer-token authentication mode for per-request caller identity, enabling more granular access control and integration scenarios. (d40ee07ef)

### Fixed

- Corrected an issue where a connection profile could be resolved from an absent host, ensuring more reliable connection management. (4738e4ed9)
- Enhanced support for BYOT (Bring Your Own Token) service-account-flavored tokens in cloud AM calls, improving compatibility and usability. (2e07c8cdc)

## [v4.8.4] - 2026-09-09

### Added

- Implemented browser-based interactive login enhancements, including the ability to resolve `deploymentType` from a saved connection profile. This update eliminates the need for redundant `--type` flags when using `frodo login --browser <alias>`, streamlining the login process. (#644)

### Fixed

- Resolved an issue with browser login credential resolution by adding a `credentialOverride` option. This fix ensures that credentials are correctly applied during browser-based authentication processes. (commit 02c64674b)

## [v4.8.3] - 2026-09-08

### Fixed

- Restricted live-403 escalation to browser-started sessions only, preventing unnecessary privilege escalation attempts for service accounts or plain-user sessions. This change enhances stability by ensuring that only appropriate sessions trigger escalation processes. (#643)

## [v4.8.2] - 2026-09-08

### Fixed

- Prevented escalation on 403 errors for services unavailable on the current deployment type, enhancing stability and preventing unnecessary operations. (#642)

## [v4.8.1] - 2026-09-08

### Fixed

- Corrected the privilege classification logic to skip unnecessary classification when only one escalation candidate remains, preventing unexpected network calls and ensuring compatibility with Polly-replay e2e tests. (#641)

## [v4.8.0] - 2026-09-08

### Added

- Implemented browser-based interactive login, supporting both loopback and device flow methods, enhancing user authentication options. (#640)
- Introduced automatic least-privilege session escalation, improving security by dynamically adjusting session privileges as needed. (#640)
- Added defaultCredential preference and improved visibility of ambient browser sessions, facilitating better session management. (#640)
- Captured richer session metadata, including admin role/group, at browser-login time for enhanced session description capabilities. (#640)
- Classified browser-login callers by actual AM/AIC privilege, moving away from always using delegated privileges, for more accurate privilege representation. (#640)
- Classified self-service-safe MCP capabilities into the 'both' trust tier, ensuring appropriate access levels. (#640)

### Fixed

- Resolved login aliases in the interactive flow and fixed a mismatch in the first-save token-cache key, ensuring consistent session handling. (#640)

## [v4.7.0] - 2026-09-04

### Added

- Introduced a new Telemetry API and operations functions to support `fr-config` telemetry commands, enhancing monitoring capabilities. This includes comprehensive tests for the new feature. (#638)
- Added an optional flag to the `readJsonFile` function to ignore placeholders, providing more flexibility in JSON file handling. A corresponding test was also added to ensure functionality. (#639)

## [v4.6.1] - 2026-09-04

### Added

- Outbound HTTP/HTTPS connection keep-alive (`BaseApi.ts`): the shared module-level agents (and the per-call scoped variants) now reuse outbound TCP/TLS connections between axios calls (`keepAlive: true`, `keepAliveMsecs: 1000`, `maxFreeSockets: 16`, `scheduling: 'lifo'`) instead of opening a fresh connection (TCP + TLS handshake) per request — under MCP-gateway or bulk-operation load this removes per-call connection churn, and on constrained hosts it reduces TIME_WAIT/ephemeral-port pressure. Free keep-alive sockets do not hold short-lived processes open (verified empirically on Node v24: a one-shot process making one request through the lib's agents exits naturally in ~0.2-0.3s, same as with keep-alive off, because no ref'd timer or handle survives once the request drains). Set `FRODO_NO_KEEPALIVE=1` (checked once at module-load time; `1`/`true`/`yes`, case-insensitive) to restore the old per-request-connection behavior for exotic environments or proxies that don't tolerate connection reuse.

### Fixed

- Config writers are now self-sufficient for bare library consumers that never call `initConnectionProfiles()`/`initTokenCache()`: `saveTextToFile`/`saveJsonToFile` (the shared chokepoint in `ExportImportUtils.ts`), the token-cache writers in `TokenCacheOps.ts` (`saveUserSessionToken`/`saveUserBearerToken`/`saveSaBearerToken`/`saveToken`/`purge`/`flush`, plus `readToken`'s cache load), and the raw `writeFileSync` sites in `ConnectionProfileOps.ts` (`setConnectionProfileAlias`/`deleteConnectionProfileAlias`/`deleteConnectionProfile`) create the target file's directory (recursively, best-effort) before writing, instead of failing with a confusing ENOENT. The token-cache reads now treat a missing cache file as an empty cache (start fresh and create it on write) rather than failing the whole save; each site's existing failure mode is otherwise preserved (`saveTextToFile` catches+prints, token-cache ops catch+debug-log, alias ops throw `FrodoError`). The `init*` functions remain and are unchanged.
- The `DataProtection` master-key bootstrap no longer degrades into silently encrypting under an empty key: when a new master key must be generated (no `FRODO_MASTER_KEY` env var, no existing key file), the directory portion of the key-file path (`FRODO_MASTER_KEY_PATH`, or the default `~/.frodo`) is now created before the key is written, and if the key file still cannot be written (unwritable path, a parent path component is a file, permission denied, ...) the error is rethrown instead of swallowed-and-`''`-returned — previously the encryption key silently became `scrypt('', salt, 32)`, a degenerate key recoverable by anyone, and (once the config writers became directory-bootstrapping above) the weakly-encrypted blob was actually persisted. Callers see the failure through their existing semantics: `saveConnectionProfile`/`getConnectionProfile*` throw `FrodoError`, token-cache ops catch and return false. `saveConnectionProfile` also now returns false (instead of unconditional true) when the underlying profiles-file write fails.

- Outbound HTTP/HTTPS connection keep-alive (`BaseApi.ts`): The shared module-level agents and per-call scoped variants now reuse outbound TCP/TLS connections between axios calls, reducing connection churn and TIME_WAIT/ephemeral-port pressure under load. Set `FRODO_NO_KEEPALIVE=1` to restore the old per-request connection behavior. (#636, #637)

- Config writers are now self-sufficient for bare library consumers that never call `initConnectionProfiles()`/`initTokenCache()`. They create the target file's directory before writing, preventing confusing ENOENT errors. Token-cache reads treat a missing cache file as an empty cache rather than failing the whole save. (#636, #637)
- The `DataProtection` master-key bootstrap no longer silently encrypts under an empty key. If a new master key cannot be written, the error is rethrown instead of being swallowed, preventing the use of a degenerate key. Callers see the failure through their existing semantics. (#636, #637)

## [v4.6.0] - 2026-08-31

### Added

- Added a semantic color-intent theme (`theme`/`themeForMode`/`resolveThemeMode`, `ColorTheme.ts`) with built-in `dark`/`light` palettes, replacing frodo-lib's previous direct, unthemed `tinyrainbow` calls. Call sites use named intents (`error`, `warning`, `command`, `emphasis`) instead of raw hue names, resolved per `state` instance (or per the `FRODO_COLOR_THEME` env var, or a `dark` default) rather than hardcoded -- `tinyrainbow`'s `*Bright` colors are unreadable on light-background terminals, and frodo-lib had no theming at all before this, unlike frodo-cli's own (non-semantic) fix for the same problem. Also callable as a tagged template (`` theme(state)`{error text}` ``) for inline substring emphasis within a larger message, supporting arbitrarily nested blocks.
  - Added `TerminalContrastFilter` (`TerminalContrast.ts`) -- an objective WCAG 2 contrast-ratio filter over the standard 16-color ANSI palette, used to choose both built-in themes' colors instead of eyeballing them. Notably, it surfaced that no yellow (plain or bright) clears WCAG AA contrast (4.5:1) against a white background at all, so the light theme's `warning` intentionally does not use yellow, unlike the dark theme's.
  - `TerminalContrastFilter`'s background reference now also accepts an arbitrary RGB triple, not just the plain black/white it was checked against originally -- lets a consumer (e.g. frodo-cli's own richer background-specific themes) objectively contrast-check colors against a real, non-black/non-white terminal background instead of only ever the nearest extreme.
- Added `state.setColorTheme(theme: 'dark' | 'light')`/`state.getColorTheme()`, mirroring the existing `setPrintHandler`/`setErrorHandler`/etc. pattern.
- Added best-effort terminal-background-color detection (`TerminalBackgroundDetection.ts`): `detectTerminalBackgroundRgb` queries the terminal's actual background via OSC 11 (short timeout, guaranteed raw-mode/listener cleanup, skipped entirely on a non-TTY invocation), and `matchBackgroundPreset` does simple nearest-neighbor matching of a detected RGB against a caller-supplied set of named reference backgrounds. Both exported from the package root for frodo-cli's terminal-background auto-detection feature.
- Added `frodo.cloud.idmFeature` for reading, validating, and installing IDM tenant-configuration features (distinct from the existing `frodo.cloud.feature`, which covers AM-side platform entitlement flags). (commit 99f97c52d)
- Added an `irreversible` field to MCP capability metadata/descriptors (`OperationCapabilityMeta`/`McpCapabilityDescriptor`), and a `CapabilityMetadata.ts` entry documenting `agent.createAIAgent`'s partial-success semantics. (commit 99f97c52d)
- Exposed standalone script-binding introspection via `frodo.scriptType.readScriptBindings`, widening `ScriptingContextSkeleton` with the real `bindings` array and a corrected `allowLists` union type. (commit 99f97c52d)
- Added `frodo.idm.managed.schema.createManagedObjectSchemaFlatProperty`/`updateManagedObjectSchemaFlatProperty`/`removeManagedObjectSchemaFlatProperty` for flag-driven, non-relationship schema property CRUD (including nested sub-properties, enumerations, default values, and script-derived/relationship-derived virtual properties), available on any deployment that runs IDM via the generic `readSubConfigEntity`/`importSubConfigEntity` whole-type path. Also exports the supporting `MANAGED_OBJECT_SCHEMA_CREATABLE_PROPERTY_TYPES` constant/`ManagedObjectSchemaCreatablePropertyType` type (the curated, UI-facing subset of property types, distinct from the existing wire-format `ManagedObjectSchemaPropertyType`), the pure `buildManagedObjectSchemaPropertyPayload`/`extractManagedObjectSchemaPropertyFields` functions (now validating property type and matching `enumValues`/`enumTitles` lengths, throwing `FrodoError`), and the sub-property path helpers (`PropertyContainer`, `navigatePropertyPath`, `navigateToPropertyContainer`, `parseSubPropertyPath`, `setSchemaProperty`, `removeSchemaProperty`) — migrated out of frodo-cli, which had built this logic locally and is now a thin consumer.
- Added `frodo.idm.managed.schema.createManagedObjectType`/`updateManagedObjectType`/`removeManagedObjectType` for managed-object type-level (title/icon/description) create/update/remove, using the same generic `readSubConfigEntity`/`importSubConfigEntity`/`removeSubConfigEntity` whole-type path as the flat-property functions above. `createManagedObjectType` refuses if the type already exists; `updateManagedObjectType` refuses if it doesn't and returns `{ current, proposed }` for a caller-built confirmation diff; `removeManagedObjectType` relies on `removeSubConfigEntity`'s own not-found error rather than a redundant existence read. Also exports the supporting `ManagedObjectTypeFields` type, the pure `buildManagedObjectTypeSchema` function, and the `MANAGED_OBJECT_TYPE_DEFAULT_ICON` constant (`'widgets'`, a Material Design Icon name, matching that these types only ever target Cloud/ForgeOps deployments) — migrated out of frodo-cli the same way as the flat-property functions.
- Added `frodo.idm.managed.schema.createManagedObjectSchemaRelationshipProperty`/`updateManagedObjectSchemaRelationshipProperty`/`removeManagedObjectSchemaRelationshipProperty`, built on top of the existing single-sided `readManagedObjectSchemaProperty`/`updateManagedObjectSchemaProperty`/`removeManagedObjectSchemaProperty` v2-API primitives to add bidirectional (two-managed-object-type) relationship support: `create` can auto-create the reverse side in the same write via a `reverse` argument; `update`'s `withReverse` also updates the inferred reverse side as a second write, surfacing a distinct error (naming both sides) if that second write fails after the forward write already succeeded, with no automatic rollback; `remove`'s `withReverse` deletes the reverse side first, then the forward side, treating a 404 on the forward delete right after a successful reverse delete as success rather than an error (deleting a bidirectionally-auto-created pair's reverse side cascades and removes the forward side too, confirmed live). Also exports the supporting `ManagedObjectSchemaRelationshipPropertyFields`/`ManagedObjectSchemaRelationshipReverseFields` types, the pure `buildManagedObjectSchemaRelationshipPropertyPayload`/`extractManagedObjectSchemaRelationshipPropertyFields`/`toManagedObjectSchemaRelationshipReverseFields`/`inferManagedObjectSchemaRelationshipReverseIdentity` functions, and `readManagedObjectSchemaRelationshipPropertyOrNull` (a 404-as-`null` read, using the more robust `isNotFoundError` helper rather than a raw status check) — migrated out of frodo-cli the same way as the flat-property and type-level functions.

### Fixed

- `AuthenticateOps.ts`'s deployment-type detection messages, `NodeOps.ts`'s node-type-skipped warning, and `State.ts`'s default `errorHandler` colored their output with raw, unthemed `tinyrainbow` `*Bright` calls baked directly into the message text -- unlike output routed through frodo-cli's own `printHandler`/`errorHandler` overrides, these bypassed frodo-cli's color handling entirely, since the color was already embedded in the string content before any handler saw it, so frodo-cli's own readability fix for the same underlying problem couldn't reach them. Migrated all three to the new semantic theme above.
- `src/ext/axios-curlirize/curlirize.ts`'s fallback callback computed a colored string via `c.blueBright(...)` and then discarded it, printing the uncolored original instead (the same class of bug PR #633 fixed for a different color on an adjacent line). This callback is a last-resort default only used if a caller invokes the module without supplying its own callback -- frodo-lib's real curl-echo path (`BaseApi.ts`) always supplies one, routed through `state`'s `curlirizeHandler` -- and has no `state` in scope to resolve a theme from, so it now prints in plain, uncolored text via `console.log`/`console.error` rather than attempting (and, before, failing) to color it.
- `createAIAgent` no longer mutates the caller-supplied `agentData` object when sanitizing the AI-agent identity field before submission. (commit 7158f7313)
- The MCP capability registry's naming-convention inference only recognizes `delete*`-prefixed methods as delete operations, but this session's ten new `frodo.idm.managed.schema.*` schema-mutation methods (the flat-property, type-level, and relationship-property functions added above) follow this codebase's established `create*`/`update*`/`remove*` convention, not `delete*`. Left unclassified, the three `remove*` ones fell through to `operationType: 'special'`, `riskClass: 'low'`, `mutating: false` — despite deleting part of a type's schema, IDM state affecting every existing and future record — which let them slip past the `agentic`/`standard` MCP policy presets' `denyOperationTypes: ['delete', ...]`/`denyRiskClasses: ['critical']` filters (both presets are explicitly designed to withhold destructive capabilities from less-trusted profiles); the naming-convention default for `create`/`update` methods (`riskClass: 'medium'`) was too permissive too, since the existing sibling v2-API functions in this same domain are deliberately elevated to `riskClass: 'critical'` for the same reason. Added explicit `CapabilityMetadata.ts` entries for all ten (`operationType: 'delete'` plus `riskClass: 'critical'` for the three `remove*` ones; `riskClass: 'critical'` for the other seven), matching the existing `idm.managed.schema.updateManagedObjectSchemaProperty`/`removeManagedObjectSchemaProperty` entries' own precedent and reasoning — verified live against `buildCapabilityInventory`/`applyCapabilityPolicy` that all nine mutating capabilities are now excluded from `read-only`/`agentic`/`standard` and reachable only under `admin`, while the one read-only addition (`readManagedObjectSchemaRelationshipPropertyOrNull`) correctly remains available everywhere.
- `cloud.secret.pruneVersionsOfSecret` had `mutating: false`/`destructive: false` despite permanently deleting old secret versions — another instance of the same naming-convention gap (no `create`/`update`/`delete`/etc. prefix to infer from). Exposure itself was already safe by coincidence (its `secret`-keyword risk-class match already excludes it from `read-only`/`agentic`/`standard`), but the metadata was still wrong; added an explicit entry.
- Added a permanent regression guardrail (`CapabilityRegistry.test.ts`'s `getUnreviewedSpecialCapabilities`) that fails CI the moment any `'special'`-kind capability — library-wide, any domain — has no explicit `CapabilityMetadata.ts` entry at all, rather than silently inheriting the permissive `mutating: false`/`riskClass: 'low'` naming-convention default. This is the enforcement mechanism the "Special-capability audit (library-wide)" section's own comment claimed already existed (attributed to the `contract-gap-baseline.json`/`getHighRiskMixedContractViolations` guardrail) but didn't: that guardrail only checks `argumentMode: 'mixed'` capabilities with zero derived parameters, restricted to `create`/`update`/`read`/`search`/`delete` operation types across four domains — it explicitly excludes `'special'`-kind capabilities from its filter and so could never have caught this class of gap, including the ten `idm.managed.schema.*` methods and `cloud.secret.pruneVersionsOfSecret` above. Zero-tolerance (`toEqual([])`), not a baseline diff: the Aug 2026 audit already closed this gap for every capability that existed then, so the bar is zero going forward too, not "no worse than a known backlog."
- `readManagedObjectSchemaProperty`/`updateManagedObjectSchemaProperty`/`removeManagedObjectSchemaProperty` no longer reject ForgeOps deployments. These wrap IDM's dedicated v2 relationship-schema API, which is a standard IDM REST API available since IDM 7.5.0 (confirmed directly against Ping's self-hosted 7.5/8.1 REST API references and IDM 7.5.0's own release notes) and not Cloud-specific as previously assumed; the gate now rejects only classic (no IDM instance to serve it).
- `updateManagedObjectSchemaProperty`/`removeManagedObjectSchemaProperty` (and the underlying `putManagedObjectSchemaProperty`/`deleteManagedObjectSchemaProperty` API calls) now wait for the config write to fully propagate before returning by default (`?waitForCompletion=true`), matching a captured, working Platform Admin UI request for the same endpoint. IDM's schema-property config writes are asynchronous by default; an immediately-following read or dependent write (e.g. auto-creating a relationship's reverse side) could otherwise race the propagation and fail. `putConfigEntity`/`createConfigEntity`/`updateConfigEntity` already supported this via an opt-in `wait` parameter (used elsewhere, e.g. `JourneyOps`'s custom-node import); `ConfigEntityImportOptions` now also exposes an optional `wait` field, threaded through `importConfigEntities`/`importSubConfigEntity`/`removeSubConfigEntity`, defaulting to the existing (non-waiting) behavior when omitted.

### Changed

- README: added a brief mention that frodo-lib's `mcp` module supplies the capability metadata/registry behind frodo-cli's turn-key MCP server, linking to frodo-cli's own MCP docs for actual usage -- kept deliberately low-key (no dedicated section, no table-of-contents entry), since frodo-lib and frodo-cli are designed as a combo and MCP is meant to be promoted as a turn-key CLI feature, not a library one, even though the primitives happen to live here.

- Introduced a semantic color-intent theme with built-in `dark` and `light` palettes, replacing direct `tinyrainbow` calls. This includes `theme`/`themeForMode`/`resolveThemeMode` functions and supports named intents like `error`, `warning`, `command`, and `emphasis`. The theme can be set per `state` instance or via the `FRODO_COLOR_THEME` environment variable. It also supports tagged template usage for inline emphasis within messages. Additionally, `TerminalContrastFilter` now objectively selects colors based on WCAG 2 contrast ratios, and terminal background detection is available via `TerminalBackgroundDetection.ts` for better theme adaptation. (commit f04b32a91, #635)
- Added IDM feature-management capabilities with `frodo.cloud.idmFeature`, allowing for reading, validating, and installing IDM tenant-configuration features. (commit 99f97c52d)
- Exposed script-binding introspection through `frodo.scriptType.readScriptBindings`, enhancing the `ScriptingContextSkeleton` with real `bindings` and corrected `allowLists`. (commit 99f97c52d)
- Added comprehensive managed-object schema operations, including flat-property, type-level, and relationship-property CRUD functions. These operations support various property types and configurations, and are available on IDM deployments via generic config paths. This includes functions like `createManagedObjectSchemaFlatProperty` and `createManagedObjectType`, among others. (commit b9718b981)
- Implemented terminal-background-color detection with `detectTerminalBackgroundRgb` and `matchBackgroundPreset`, aiding in automatic theme adjustments based on actual terminal backgrounds. (commit 072cc9dee)

- Corrected color handling in `AuthenticateOps.ts`, `NodeOps.ts`, and `State.ts` to use the new semantic theme, ensuring consistent and readable output across different terminal backgrounds. (commit f04b32a91)
- Resolved an issue in `src/ext/axios-curlirize/curlirize.ts` where colored strings were incorrectly discarded, ensuring fallback callbacks print uncolored text when no theme is available. (commit f04b32a91)
- `createAIAgent` now avoids mutating the input `agentData` object during identity sanitization. (commit 7158f7313)
- Updated MCP capability registry to correctly classify new schema-mutation methods, ensuring appropriate risk classifications and operation types are applied. (commit 99f97c52d)
- Fixed `cloud.secret.pruneVersionsOfSecret` metadata to reflect its destructive nature, aligning with its actual behavior of deleting secret versions. (commit 99f97c52d)
- Added a regression guardrail in `CapabilityRegistry.test.ts` to prevent unreviewed special capabilities from defaulting to permissive classifications. (commit 99f97c52d)
- Adjusted `readManagedObjectSchemaProperty` and related functions to support ForgeOps deployments, correcting previous assumptions about API availability. (commit 5c7029487)
- Ensured `updateManagedObjectSchemaProperty` and `removeManagedObjectSchemaProperty` wait for configuration write propagation by default, preventing race conditions in subsequent operations. (commit 24fe72fd7)

- Updated README to mention frodo-lib's role in supplying capability metadata for frodo-cli's MCP server, with a link to frodo-cli's documentation for further details. (commit f1be8fca7)

## [v4.5.0] - 2026-08-25

### Added

- Introduced `OidcNode` condition in `JourneyOps` to enhance scripted node conditions. (commit 672a907e8)
- Added structured provisioning status for `createAIAgent` and normalized identity UID in `AgentOps`. (commit bffb6a296)
- Implemented Cloud-only individual schema property CRUD operations in `ManagedObjectOps`. (commit 986133b6b)
- Added node schema discovery and Just-In-Time (JIT) find-or-create functionality in `NodeOps`. (commit 08507f623)

### Changed

- Guarded managed-system-object types on generic config paths and exported realm-context helper for MCP resolvers. (commit 82feaf5e1)
- Split schema operations into dedicated files and hardened system-type guards in `ManagedObjectOps`. (commit 471260760)
- Enhanced MCP capability surface by excluding cache domain and correcting risk classifications. (commit 321e1334c, 65f837f9d, 885e9cb8c)
- Updated `generate-help.mjs` to fix signature parsing and scan utilities, excluding non-agentic utility tools. (commit f0f1a5f94)

### Fixed

- Completed a sweep to correct misclassification of "not found" errors across create-if-absent flows. (commit 3bc50b922)
- Stopped treating any read failure as "not found" in `AgentOps` and `OAuth2ClientOps`. (commit 565089122)
- Made auto-derived parameters the master and used overrides for annotation only in MCP. (commit 28c7b2eba)

## [v4.4.2] - 2026-08-20

### Fixed

- `MappingOps.readSyncMappings` and `MappingOps.updateMapping` no longer throw `Cannot read properties of null (reading 'name')` when a tenant's legacy `sync.json` `mappings` array contains a null/malformed entry; such entries are now skipped instead of aborting the operation. (PR #631)
- `ThemeOps.getRealmThemes` now filters out null/malformed entries from the `ui/themerealm` config entity's per-realm theme array, preventing `Cannot read properties of null (reading 'name'/'_id')` in `readTheme`, `readThemeByName`, `exportThemes`, `updateTheme`, and `updateThemes`. (PR #631)

## [v4.4.1] - 2026-08-19

### Added

- Added `readScriptSource`, `readScriptSourceByName`, and `updateScriptSource` to `ScriptOps`, returning/accepting a script's plain-text source directly instead of the full `ScriptSkeleton` wrapper.
- Added `listScripts` to `ScriptOps`, returning lightweight script summaries (`_id`, `name`, `context`, `language`, `evaluatorVersion`, `default`) without script bodies.
- Added a `required` flag to Help.ts's generated parameter metadata, derived from the real TypeScript signature rather than JSDoc prose.
- The MCP capability registry now derives parameter contracts from the Help.ts catalog as a fallback when no explicit capability metadata override exists, closing several previously-unconstrained mixed-argument capabilities automatically.
- The MCP tool runtime now enforces a default response-size safety net for list/search results, slicing oversized array responses by a byte budget (with pagination continuation metadata) instead of only warning about them.

### Fixed

- Corrected `script.getLibraryScriptNames`'s capability metadata: it is a local helper requiring a `ScriptSkeleton` argument, not a parameterless list operation, and is now excluded from the MCP capability surface.

- Added `readScriptSource`, `readScriptSourceByName`, and `updateScriptSource` to `ScriptOps`, allowing direct interaction with a script's plain-text source instead of the full `ScriptSkeleton` wrapper. (b97c90d11)
- Introduced `listScripts` to `ScriptOps`, providing lightweight script summaries (`_id`, `name`, `context`, `language`, `evaluatorVersion`, `default`) without including script bodies. (b97c90d11)
- Implemented a `required` flag in Help.ts's generated parameter metadata, derived from the actual TypeScript signature for improved accuracy. (bb5502524)
- Enhanced the MCP capability registry to derive parameter contracts from the Help.ts catalog as a fallback when no explicit capability metadata override exists, automatically constraining several previously-unconstrained mixed-argument capabilities. (bb5502524)
- Introduced a default response-size safety net in the MCP tool runtime for list/search results, which slices oversized array responses by a byte budget with pagination continuation metadata. (bb5502524)

- Corrected `script.getLibraryScriptNames`'s capability metadata: it is a local helper requiring a `ScriptSkeleton` argument and is now excluded from the MCP capability surface to prevent crashes when called without arguments. (bb5502524)

## [v4.4.0] - 2026-08-18

### Added

- Introduced functions to load environment files and replace environment-specific values, enhancing configuration management capabilities. This includes support for config manager placeholders and associated tests. (#625, af75c9b6d)

## [v4.3.3] - 2026-08-18

### Fixed

- Stopped probing IDM version on every login, resolving it lazily for ForgeOps discovery only, optimizing login performance. (#629)

## [v4.3.2] - 2026-08-18

### Added

- Introduced `frodo.utils.version.getBuildTimestamp()` to expose a real build timestamp for builds. This utility aids in tracking and debugging build versions. (#89d093539)
- Added relationship read/add/remove/replace helpers to `ManagedObjectOps`, enhancing the management of object relationships. (#47246e950)
- Implemented `cloud.log.searchEvents`, a composed audit-search primitive that auto-chunks search events across the Log API's ~24-hour window limit. (#568773fbb)
- Added `findScriptReferences` to `JourneyOps`, providing a structural/relationship skill for script management. (#9068046d7)
- Enabled auto-resolution of a connection profile's password when only a username is provided, simplifying authentication processes. (#d7ffc0ad5)
- Introduced `ManagedSystemObjectOps` and gated it to the admin policy, expanding administrative capabilities. (#f2df3e615)
- Added tracking of IDM version alongside AM version in the state module, improving version management. (#590e4fab8)

### Changed

- Refactored `resolvePerpetratorUuid` into a structured `resolveIdentity`, enhancing identity resolution processes. (#b44859954)
- Allowed explicit classification overrides in capability metadata, offering more flexibility in capability management. (#7e2d5c36b)

### Fixed

- Stopped the routing tier from overriding query relevance and added symmetric caller-identity semantic aliases, improving query accuracy. (#43a5c2009)
- Made `find_skills`' notes field competitive and ceased boosting mutating identity skills, ensuring fair skill evaluation. (#96eacce83)
- Prevented leaking of live bearer/session tokens through `info.getInfo` and documented `getSessionInfo`'s service-account caveat, enhancing security. (#eda17baff)
- Corrected `idm.managed.createManagedObject`'s descriptor parameter order, ensuring accurate parameter handling. (#0f6766d44)
- Closed two descriptor parameter-count gaps identified by strengthening regression tests, improving test coverage and reliability. (#483aeda49)
- Resolved identity issues where the cloud's realm-prefixed user type was used on ForgeOps, ensuring correct identity handling. (#c35ce1dbd)
- Un-gated `resolveIdentity` from the managedSystem admin-only tier, broadening its accessibility. (#48b3a98e1)
- Closed two special/risk gaps in capability policy gating, enhancing security measures. (#54d77154d)
- Populated log API credentials during generic login, ensuring proper credential management. (#e1071c1f7)

### Documentation

- Documented the relationship-write pattern on managed object PATCH, providing guidance for developers. (#e833c28f5)
- Updated documentation to teach `cloud.log.*` the log-source taxonomy and filter syntax, clarifying logging capabilities. (#11946888f)

## [v4.3.1] - 2026-08-17

### Changed

- Internal pipeline update release. This release updates CI/CD or release automation under `.github/` without changing functional behavior.

## [v4.3.0] - 2026-08-17

### Added

- Introduced semantic skill aliases in the MCP module, enabling fuzzy catalog-term matching for more flexible object-family resolution without exact-string coupling. This feature enhances the adaptability of object management by allowing semantic identifier matching. (#626, commit 5b739f538)
- Added config-entity hydration in the MCP module, which unifies discovery hydration processes. The new `hydrateMcpDiscoveryContext()` function supports both managed-object type hydration and config entity execution, streamlining configuration management. (#626, commit 5b739f538)
- Implemented a library function to prune old secret versions, aiding in the management of secret versioning and potentially supporting future CLI commands for secret version pruning. (#624, commit a8643f59f)

### Changed

- Enhanced the MCP module with executeRecommended auto-dispatch functionality, improving the automation and efficiency of recommended actions within the system. (#626, commit 5b739f538)

### Fixed

- Improved semantic identifier matching in the MCP module, enhancing the accuracy and reliability of object-family resolution processes. (#626, commit 5b739f538)

## [v4.2.1] - 2026-08-08

### Added

- Introduced dynamic resolution of managed object families in the MCP module, enhancing flexibility in handling object hierarchies. This feature allows for more adaptive and context-aware management of object relationships. (#623, commit f6e258993)
- Added semantic object family discovery in the MCP module, improving the ability to categorize and manage objects based on their semantic relationships. This addition facilitates more intuitive and efficient object management. (#623, commit f3e1dccd1)
- Enhanced managed-object discovery and diagnostics in the MCP module, providing improved tools for identifying and troubleshooting object configurations. This enhancement aids developers in maintaining and optimizing their deployments. (#623, commit 825ef8e58)

## [v4.2.0] - 2026-08-08

### Added

- Introduced deployment-aware capability routing in the MCP module, allowing for more dynamic and context-sensitive routing of capabilities. This enhances the flexibility and scalability of deployments. (#622, commit 34b345d0)
- Added a new MCP profile registry, which enables the registration and management of profiles within the MCP system. This feature supports better organization and retrieval of profile data. (#622, commit f619290f)

### Changed

- Switched the canonical API to use skills naming within the MCP module, aligning terminology with industry standards and improving developer understanding and integration. (#622, commit c6d1d856)
- Adopted a hybrid MCP dispatch runtime, optimizing the performance and responsiveness of the MCP system by integrating multiple dispatch strategies. (#622, commit 648c7ec3)

### Fixed

- Normalized skills assertions formatting in MCP tests, improving the consistency and reliability of test outputs. (commit 78a879c1)

## [v4.1.8] - 2026-08-07

### Changed

- Updated the service account naming scheme to be more user-identifiable, enhancing clarity when managing multiple accounts. This change improves the readability and management of service accounts within the system. (#620, commit e51d2f14)

## [v4.1.7] - 2026-08-03

### Changed

- Internal changes only. This release does not introduce functional behavior changes.

## [v4.1.6] - 2026-08-02

### Changed

- Internal pipeline update release. This release updates CI/CD or release automation under `.github/` without changing functional behavior.

## [v4.1.5] - 2026-08-02

### Changed

- Cosmetic version update release. This release records a version or release-state change without additional functional behavior changes.

## [v4.1.4] - 2026-08-02

### Changed

- Internal pipeline update release. This release updates CI/CD or release automation under `.github/` without changing functional behavior.

## [v4.1.3-2] - 2026-08-01

### Changed

- Internal pipeline update release. This release updates CI/CD or release automation under `.github/` without changing the action's functional behavior.

## [v4.1.3-1] - 2026-08-01

### Added

- Introduced API functions for importing raw configuration with `fr-config-manager` push commands, enhancing flexibility in configuration management. (#567)
- Added support for AI agent integration and improved handling of managed objects. (#580)
- Implemented library functions to export, import, and delete IGA-related configurations, including workflows, events, certification templates, request forms, and glossaries. This facilitates comprehensive IGA management within the library. (#554, #553, #552, #551)
- Added composable filters for bulk AM script operations, allowing selection by metadata such as language and context. (#599)
- Added ability to determine if a tenant is an IGA tenant, enabling conditional access to IGA endpoints. (#546)

### Changed

- Enhanced error handling and security features, and updated node APIs to be version-aware. (#588, #587)
- Refactored realm naming to support dashes, maintaining backward compatibility by escaping '-' as '--'. (#581)
- Improved agent import logic to handle identity inclusion, enhancing code clarity. (#589)

### Fixed

- Resolved a bug where indeterminate loading spinners conflicted with curlirize messages in the console by routing messages through `printMessage` and `printError`. (#583)
- Fixed an issue with Forgeops deployments to allow full AM configuration export/import. (#582)
- Corrected a bug in app deletion to ensure connector and mapping dependencies are deleted when `deep=true`. (#547)
- Addressed a bug with root realm managed object prefixes to correctly handle the root realm name. (#544)
- Fixed workflow export issues in certain tenants by aligning workflow commands with tenant configurations. (#607)
- Resolved a bug in ESV secretstore export/import related to root realm 403 errors and mapping imports with `_rev` attributes. (#549)
- Fixed PolicySet `--prereqs` import to create missing resource types before importing PolicySets, preventing import failures. (#578)
- Improved AM version parsing to handle incomplete serverinfo responses gracefully. (#594)

### Removed

- Removed functions deprecated in versions 2.0.0 and 4.0.0, streamlining the codebase. (#565)

## [4.1.3-0] - 2026-07-25

## [4.1.2] - 2026-07-24

## [4.1.1] - 2026-07-24

### Changed

- Updated Authentication Settings API version negotiation to use endpoint-specific protocol/resource headers for global vs realm configuration calls, improving compatibility with environments expecting `protocol=1.0` on global config endpoints (PR #605).
- Updated console color rendering to use `tinyrainbow` bright variants in default error and diagnostic paths, improving readability of CLI-integrated library output without changing API behavior (PR #606).

### Fixed

- Fixed IGA workflow export pagination across tenants with different paged-results behavior by normalizing query offset handling and making governance search aggregation robust to null `totalCount`/`totalHits` values (PR #607).
- Fixed node orphan discovery/removal reliability by hardening node-version resolution across mixed node payload shapes, deduplicating orphan candidates by node ID, improving active/total/orphan count consistency, adding richer delete failure diagnostics, and processing container nodes after dependent child nodes during prune operations (PR #609, fixes #608).

## [4.1.1-3] - 2026-07-24

## [4.1.1-2] - 2026-07-24

## [4.1.1-1] - 2026-07-24

## [4.1.1-0] - 2026-07-23

## [4.1.0] - 2026-07-20

### Added

- Added support for including IGA event certification templates in certification template read, export, and delete flows, along with related variable dependency handling in exports and imports (PR #603).
- Added `onlyCustom` support for full config export/import so callers can limit request type handling to custom request types during IGA migrations (PR #603).
- Added more flexible IGA workflow and certification template operations, including force delete support, separate draft/published workflow deletion options, and updated export behavior for workflows (PR #603).

### Fixed

- Fixed IGA query helpers to return complete result sets instead of truncated pages for workflows, request types, and certification templates (PR #603).
- Fixed request type imports and patches so non-custom request types behave more like the UI, including low-level patch support when needed (PR #603).

## [4.0.2-0] - 2026-07-17

## [4.0.1] - 2026-07-16

### Added

- Added `Startup.readStatus()` in cloud Startup ops to expose current environment restart status directly (PR #601), with help metadata coverage updated.
- Added composable `ScriptFilter` support for bulk AM script operations, including nested `AND`/`OR` conditions and `evaluatorVersion` filtering in script read/delete paths and related MCP capability metadata (PR #599).

### Changed

- `Journey.exportJourney()` now returns `MultiTreeExportInterface` and includes dependency trees when dependency export is enabled, instead of returning a single-tree payload (PR #595).
- Journey dependency resolution now recognizes both `InnerTreeEvaluatorNode` and `BackChannelInitNode` tree references during export/import dependency processing (PR #595).
- AM service import/update handling now operates on cloned service payloads in `putFullService()` to avoid mutating caller-provided data and to preserve email service `transportType` handling across circular dependency flows (PR #597).

### Fixed

- Fixed cloud secret export behavior when `includeActiveValues` is enabled but `useInPlaceholders` is disabled: active values are now skipped with a warning instead of attempting invalid active-value reads/exports (PR #592).
- Fixed service-account JWT audience construction in `AuthenticateOps.createPayload()` to avoid duplicate port injection and trailing-slash URL mismatches that could invalidate token requests (PR #591).
- Hardened AM semantic version parsing for standalone deployments with partial `serverinfo` payloads by accepting `version`/`fullVersion` and using a safe fallback instead of throwing (PR #594).

## [4.0.1-6] - 2026-07-15

## [4.0.1-5] - 2026-07-15

## [4.0.1-4] - 2026-07-15

## [4.0.1-3] - 2026-07-15

## [4.0.1-2] - 2026-07-14

## [4.0.1-1] - 2026-07-14

## [4.0.1-0] - 2026-07-14

## [4.0.0] - 2026-07-14

### Added

- Added support for node versioning and the new (v2.0 and newer) nodes in journeys/trees.
  - Added AM 8.1+ compatible node version support in node API/Ops paths and read helpers.
- Added library support for `fr-config-manager` commands in the CLI.
- Custom Nodes
  - Added support for Node Designer Nodes through several API and Ops functions to allow for doing exports, imports, deletes, etc. with custom node configurations.
  - Just like with journeys, custom nodes get exported and imported in the same way as they do from AIC/AM, so you can import Frodo exported custom nodes into AIC/AM and vice versa.
  - Additionally, journeys were updated to include custom node dependencies during exports. Even if a journey is exported with Frodo and contains these dependencies in the export JSON, they can still be imported into AIC/AM using the admin UI as it should ignore the custom node dependencies (since AIC/AM doesn't support exporting them yet).
- Added the ability to authenticate to an AM classic deployment using Amster credentials (i.e. a public/private key pair). The private key can be in a variety of formats such as PKCS, JWK, and OpenSSH, but is ultimately stored in PKCS#8 format. You can also use encrypted private keys by providing the passphrase when creating the connection profile.
- Added MCP runtime support in the library, including capability metadata/registry, capability policy composition, tool manifest/runtime, and descriptor count/search/read/list/update operation coverage.
- Added Cloud IGA API/Ops coverage for glossaries, request forms, request types, certification templates/events, and workflows (export/import/delete/read/list style operations).
- Added initial WSFed support for AIC.
- Added Cloud AI Agent support (API/Ops and export/import/read/delete flows), including identity and privilege handling during create/update/delete and import operations.
- Added Direct Configuration Control support (including updated session handling and final URL/scope alignment).
- Added connection profile aliases.
- Added API/Ops support for raw config write/import (`putRaw*` and `importRawConfig`).
- Added more secret store API/Ops functions for cloud ESV secret store export/import and mapping-oriented operations.
- Added support for authentication/configuration header overrides via environment variables.

### Changed

- **_BREAKING_**: Updated Node.js supported version matrix:
  - Added support for v26
  - Added support for v24
  - **_BREAKING_**: Dropped support for v18
- **_BREAKING_**: Removed functions deprecated in 2.x and functions deprecated in 4.0.0.
- Secret Store Management
  - Changes how existing secret store functions work to allow for doing ESV secret store exports/imports within AIC.
  - Adds additional functions for modifications to the mappings specific to a secret store.
- MCP journey exports now default to thin bundles.
- Authentication module ID normalization was added for export paths to reduce filename collision issues.
- Full AM configuration export/import behavior for ForgeOps deployments was improved for ForgeOps-compatible commands.
- Realm naming handling was updated to support dashes reliably.
- Service account scope lookups now use caching to reduce repeated calls.
- Updated dependencies.

### Fixed

- \#519: Updated AdminOps.ts to again properly grant oauth2 client admin privileges after changes in AIC broke `grantOAuth2ClientAdminPrivileges`.
- rockcarver/frodo-cli#568: Frodo Library now allows connections to AM hosts with expired SSL/TLS certificate when using state.setAllowInsecureConnections(true).
- \#577, #578: Fixed PolicySet prereq imports (`set import --prereqs`) to create missing resource types before PolicySet import and to better handle missing prereq policy/resource data.
- rockcarver/frodo-cli#553: Fixed log fetch query filter encoding so `_queryFilter` is applied correctly in cloud log requests.
- Fixed header override application to ensure overrides are consistently applied.
- Fixed root realm managed object prefix handling.
- Fixed deep application deletes to also delete dependent connectors and mappings.
- Fixed intermittent journey import failures involving custom nodes.
- Fixed case-insensitive filename conflicts for the Federation authentication module during export/import flows.
- Improved connection profile decrypt error output and related diagnostics.

## [4.0.0-48] - 2026-07-13

## [4.0.0-47] - 2026-07-13

## [4.0.0-46] - 2026-07-10

## [4.0.0-45] - 2026-07-10

## [4.0.0-44] - 2026-07-06

## [4.0.0-43] - 2026-05-18

## [4.0.0-42] - 2026-05-12

## [4.0.0-41] - 2026-05-12

## [4.0.0-40] - 2026-05-12

## [4.0.0-39] - 2026-04-25

## [4.0.0-38] - 2026-04-21

## [4.0.0-37] - 2026-04-17

## [4.0.0-36] - 2026-04-08

## [4.0.0-35] - 2026-03-30

### Added

- Added library support for `fr-config-manager` commands in the CLI.
- Custom Nodes
  - Added support for Node Designer Nodes through several API and Ops functions to allow for doing exports, imports, deletes, etc. with custom node configurations.
  - Just like with journeys, custom nodes get exported and imported in the same way as they do from AIC/AM, so you can import Frodo exported custom nodes into AIC/AM and vice versa.
  - Additionally, journeys were updated to include custom node dependencies during exports. Even if a journey is exported with Frodo and contains these dependencies in the export JSON, they can still be imported into AIC/AM using the admin UI as it should ignore the custom node dependencies (since AIC/AM doesn't support exporting them yet).
- Added the ability to authenticate to an AM classic deployment using Amster credentials (i.e. a public/private key pair). The private key can be in a variety of formats such as PKCS, JWK, and OpenSSH, but is ultimately stored in PKCS#8 format. You can also use encrypted private keys by providing the passphrase when creating the connection profile.

### Changed

- **_BREAKING_**: Updated Node.js supported version matrix:
  - Added support for v25
  - Added support for v24
  - **_BREAKING_**: Dropped support for v18
- Secret Store Management
  - Changes how existing secret store functions work to allow for doing ESV secret store exports/imports within AIC.
  - Adds additional functions for modifications to the mappings specific to a secret store.
- Updated dependencies

### Fixed

- \#519: Updated AdminOps.ts to again properly grant oauth2 client admin privileges after changes in AIC broke `grantOAuth2ClientAdminPrivileges`.
- rockcarver/frodo-cli#568: Frodo Library now allows connections to AM hosts with expired SSL/TLS certificate when using state.setAllowInsecureConnections(true).

## [3.3.6-1] - 2026-01-24

## [3.3.6-0] - 2026-01-24

## [3.3.5] - 2026-01-21

## [3.3.4] - 2026-01-19

### Changed

- This release enables the library to support Proxy Connect in PingOne Advanced Identity Cloud through the use of custom authentication headers.

### Fixed

- \#519: Fixed an error generated by the `frodo admin grant-oauth2-client-admin-privileges` command due to changes in AIC default configuration.
- Updated dependencies with security issues.

## [3.3.4-0] - 2026-01-16

### Changed

This release enables the library to support Proxy Connect in PingOne Advanced Identity Cloud through the use of custom authentication headers.

## [3.3.3] - 2025-09-15

## [3.3.2] - 2025-09-11

## [3.3.1] - 2025-07-21

### Fixed

- log fetch now repects the log API request limit (1 per second)
- log fetch now passes transaction id and filter expression to backend log API

## [3.3.0] - 2025-06-17

## [3.2.0] - 2025-06-17

### Changed

This release enables the library to return partial exports when errors occur during exports and imports. This allows for the CLI and other clients to still use the partial exports for exports that were successful.

Note that only a few of the export and import functions were updated, mainly the ones handling journeys, to adress journey export issues reported in the CLI.

Generally, the way it works is to keep an array of errors that occur during exports/imports, and at the end throw a FrodoError with those errors in addition to the partial export object(s). The CLI can then decide when an error occurs if they want to utilize the partial exports when the error is thrown.

## [3.1.1-0] - 2025-06-17

## [3.1.0] - 2025-04-04

### Added

- New methods on State to allow setting global retry config as an [IAxiosRetryConfig](https://github.com/softonic/axios-retry/blob/4019333df603bf1bb27dae9311a96dd8edbe102b/src/index.ts#L10) object. Default is to have no retry config to maintain current behaviour.

### Fixed

- rockcarver/frodo-cli#477: Frodo Library now properly includes the transformation script for both `Social Provider Handler Node` and `Legacy Social Provider Handler Node`.
- rockcarver/frodo-cli#482: Frodo Library now properly honors the NO_PROXY environment variable in addition to HTTP_PROXY and HTTPS_PROXY.

## [3.0.4-2] - 2025-04-03

## [3.0.4-1] - 2025-04-02

### Added

- New methods on State to allow setting global retry config as an [IAxiosRetryConfig](https://github.com/softonic/axios-retry/blob/4019333df603bf1bb27dae9311a96dd8edbe102b/src/index.ts#L10) object. Default is to have no retry config to maintain current behaviour.

### Fixed

- rockcarver/frodo-cli#477: Frodo Library now properly includes the transformation script for both `Social Provider Handler Node` and `Legacy Social Provider Handler Node`.
- rockcarver/frodo-cli#482: Frodo Library now properly honors the NO_PROXY environment variable in addition to HTTP_PROXY and HTTPS_PROXY.

## [3.0.4-0] - 2025-03-31

## [3.0.3] - 2025-03-11

### Fixed

- rockcarver/frodo-cli#479: Fixes issues introduced by a recent PingOne Advanced Identity Cloud release (16747.0 on 27 Feb 2025) which prevented Frodo from correctly determining the deployment type of `cloud` and led to failures when adding connection profiles and creating service accounts.

## [3.0.2] - 2025-03-10

### Fixed

- rockcarver/frodo-cli#479: Fixes issues introduced by a recent PingOne Advanced Identity Cloud release (16747.0 on 27 Feb 2025) which prevented Frodo from correctly determining the deployment type of `cloud` and led to failures in the `frodo conn save` and `frodo conn add` commands when Frodo was attempting to create service accounts with scopes that are not available in an environment.
- Updated dependencies with vulnerabilities

## [3.0.1] - 2025-01-23

### Changed

- Support for new export options for full config exports. By default, the full exports will now only export "importable" config, i.e. the non-read only config, unless otherwise specified by the read only flag. However, just as it was before, all realms and global config will be exported by default unless otherwise specified by the new flags for realm only and global only.
- Removes duplicate IdP config exported as part of the SocialIdentityProviders service in the full config export since they are already exported separately. The service is still exported, but the nextDescendents field is deleted before returning the full export.

### Added

- New functions to read and import individual config schemas. For example, read or import just the user_role schema from the managed objects entity.

### Fixed

- Improved IdP imports where not including the redirectAfterFormPostURI attribute in the import would cause it to throw an HTTP 500 error.
- Updated dependencies with vulnerabilities

## [3.0.1-7] - 2025-01-22

## [3.0.1-6] - 2025-01-22

## [3.0.1-5] - 2025-01-21

## [3.0.1-4] - 2025-01-21

## [3.0.1-3] - 2025-01-21

## [3.0.1-2] - 2025-01-21

## [3.0.1-1] - 2025-01-21

## [3.0.1-0] - 2024-11-14

## [3.0.0] - 2024-11-05

### Added

- Add governance API factory under `frodo.factory`:
  - `generateGovernanceApi`: Generates a Governance Axios API instance

### Changed

Fixes and improvements to imports and exports:

- Updated comments and type information to be more accurate and fix typos
- Fixed TrustedJWTIssuer exports/imports (since these will be included as part of the full config export/import in the future PR)
- Fixed service imports to work for federation services
- **_BREAKING_**: Updated exports for agents and esv secrets/variables to have a singular instead of plural type (i.e. `agents` => `agent`, `secrets` => `secret`, `variables` => `variable`). The reason for this is to make them more consistent with the rest of the exports which are also singular, and also because secrets plural will be used for exporting AM secret config in the future.
- **_BREAKING_**: For full exports, duplicate config is now deleted from the IDM exports since themes, email templates, and mappings are all handled separately.
- Fixed full imports to only import if the full import config contains the items being imported rather than erroring out.
- Fixed full imports to return the config items that were imported
- Fixed email template imports/exports. For exports, there was a bug with the api where not all email templates were being exported using “emailTemplate” as the type, but it was fixed by using “emailTemplat” as the type instead (not sure why this works, but it’s the best solution I could find to fix the problem).
- Moved functionality for handling env substitution and entity filters from CLI to lib for IDM exports/imports.
- Fixed a few bugs with importing/exporting journeys. The main issue that was found was that if you were importing a journey containing nodes that are not supported by the current deployment (e.g. IDM journey nodes from cloud being imported into a classic deployment of AM), the journey would still be imported. This would cause an error to be thrown on export of the journey preventing it as well as other journeys from being exported on full export. The fix here was to just prevent the import of the journey if this happens by erroring out to prevent those errors from happening on export.
- Fixed a few bugs with script imports to allow each of the 3 types of imports to work (i.e. if scripts are a single unencoded string, if scripts are a single encoded string, and if scripts are a decoded array).

## [2.3.1-0] - 2024-11-05 [YANKED]

## [2.3.0] - 2024-11-01 [YANKED]

## [2.2.1-0] - 2024-10-31

## [2.2.0] - 2024-10-10

### Added

- Expose API factory to developers using Frodo Library to configure AIC, ForgeOps, and PingAM deployments.

  Under `frodo.factory` developers now have access to:

  - `generateAmApi`: Generates an AM Axios API instance
  - `generateOauth2Api`: Generates an OAuth2 Axios API instance
  - `generateIdmApi`: Generates an IDM Axios API instance
  - `generateLogKeysApi`: Generates a LogKeys API Axios instance
  - `generateLogApi`: Generates a Log API Axios instance
  - `generateEnvApi`: Generates an Axios instance for the Identity Cloud Environment API
  - `generateReleaseApi`: Generates a release (Github or Npm) Axios API instance

### Fixed

- rockcarver/frodo-cli#445: Fixed an issue introduced with an update to Advanced Identity Cloud which renamed scopes for an upcoming feature and broke Frodo Library in a number of places.

## [2.1.2-0] - 2024-08-26

### Added

- Improve support for custom platform deployments (non-forgeops or customized forgeops)

  - rockcarver/frodo-cli#429: Added state functions to support custom oauth2 clients for IDM API calls:
    - `state.setAdminClientId(clientId: string): void`
    - `state.getAdminClientId(): string`
    - `state.setAdminRedirectUri(redirectUri: string): void`
    - `state.getAdminRedirectUri(): string`

  - rockcarver/frodo-cli#359: Added state functions to support custom IDM host URLs for all IDM API calls (e.g. platform deployments hosting AM and IDM on/in different DNS hosts/domains):
    - `state.setIdmHost(host: string): void`
    - `state.getIdmHost(): string`

## [2.1.1] - 2024-08-23

### Fixed

- Fixed the issue where the types were not specified correctly for consumers using ESM modules. When attempting to consume frodo with the tsconfig of `NodeNext` for `module` and `moduleResolution`, or `ESNext` for `module` and `Bundler` for `moduleResolution`, it was unable to determine types.

## [2.1.1-0] - 2024-08-23

## [2.1.0] - 2024-08-19

### Added

- Improvements to script handling:
  - Added the option to import scripts by id.
  - Implementing `useStringArrays` in exports and allowing imports to support single-string scripts in addition to string array scripts.

- \#247 - Support for Advanced Identitty Cloud Environment Promotion API (Location in library: `frodo.cloud.env.promotion`)

- \#432 - Support for Advanced Identitty Cloud ESV Count API (Location in library: `frodo.cloud`)

- \#433 - Support for Advanced Identitty Cloud Environment Certificate API (Location in library: `frodo.cloud.env.cert`)

- \#434 - Support for Advanced Identitty Cloud Environment CSR API (Location in library: `frodo.cloud.env.csr`)

- \#435 - Support for Advanced Identitty Cloud Environment Content Security Policy API (Location in library: `frodo.cloud.env`)

- \#436 - Support for Advanced Identitty Cloud Environment Cookie Domains API (Location in library: `frodo.cloud.env`)

- \#437 - Support for Advanced Identitty Cloud Environment Custom Domains API (Location in library: `frodo.cloud.env`)

- \#438 - Support for Advanced Identitty Cloud Environment Federation Enforcement API (Location in library: `frodo.cloud.env`)

- \#439 - Support for Advanced Identitty Cloud Environment Release API (Location in library: `frodo.cloud.env`)

- \#440 - Support for Advanced Identitty Cloud Environment SSO Cookie API (Location in library: `frodo.cloud.env`)

### Fixed

- Fixes to script handling
  - Fixed script imports so that they can correctly import a single script.
  - Make getting library scripts recursive in the event that there are library scripts dependent on other library scripts so that they all get exported.

- \#448: Frodo Library now accepts an additional optional boolean param `wait`, which if provided delays the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out, to the following `frodo.idm.config` functions:
  - createConfigEntity
  - updateConfigEntity

- \#450: Mitigated [CVE-2024-39338](https://github.com/advisories/GHSA-8hc4-vh64-cxmj)

- rockcarver/frodo-cli#428: Frodo Library now includes the `loglevel` dependency.

- rockcarver/frodo-cli#430: Frodo now properly supports exporting and importing of the email service with secondary configurations.

## [2.0.4] - 2024-08-19

### Added

- \#247 - Support for Advanced Identitty Cloud Environment Promotion API (Location in library: `frodo.cloud.env.promotion`)

### Changed

- Deprecated old location of ESV Count API `frodo.cloud.esvCount.getEsvCount` and added new location `frodo.cloud.getEsvCount`

## [2.0.4-0] - 2024-08-16

## [2.0.3] - 2024-08-13

### Added

- \#435 - Support for Advanced Identitty Cloud Environment Content Security Policy API (Location in library: `frodo.cloud.env`)
- \#436 - Support for Advanced Identitty Cloud Environment Cookie Domains API (Location in library: `frodo.cloud.env`)
- \#437 - Support for Advanced Identitty Cloud Environment Custom Domains API (Location in library: `frodo.cloud.env`)
- \#438 - Support for Advanced Identitty Cloud Environment Federation Enforcement API (Location in library: `frodo.cloud.env`)
- \#439 - Support for Advanced Identitty Cloud Environment Release API (Location in library: `frodo.cloud.env`)
- \#440 - Support for Advanced Identitty Cloud Environment SSO Cookie API (Location in library: `frodo.cloud.env`)

### Fixed

- \#448: Frodo Library now accepts an additional optional boolean param `wait`, which if provided delays the response until an OSGi service event confirms the change has been consumed by the corresponding service or the request times out, to the following `frodo.idm.config` functions:
  - createConfigEntity
  - updateConfigEntity

- \#450: Mitigated [CVE-2024-39338](https://github.com/advisories/GHSA-8hc4-vh64-cxmj)

## [2.0.2] - 2024-08-06

### Added

- \#432 - Support for Advanced Identitty Cloud ESV Count API (Location in library: `frodo.cloud.esvCount`)
- \#433 - Support for Advanced Identitty Cloud Environment Certificate API (Location in library: `frodo.cloud.env.cert`)
- \#434 - Support for Advanced Identitty Cloud Environment CSR API (Location in library: `frodo.cloud.env.csr`)

### Fixed

- rockcarver/frodo-cli#428: Frodo Library now includes the `loglevel` dependency.

## [2.0.1] - 2024-08-05

### Fixed

- rockcarver/frodo-cli#430: Frodo now properly supports exporting and importing of the email service with secondary configurations.

## [2.0.1-2] - 2024-08-05

### Fixed

- rockcarver/frodo-cli#430: Frodo now properly supports exporting and importing of the email service with secondary configurations.

## [2.0.1-1] - 2024-07-26

## [2.0.1-0] - 2024-07-25

## [2.0.0] - 2024-07-19

### Changed

#### Multi-Instantiability

2.x introduces breaking changes to support multiple instances of the library to run concurrently and connect to multiple different Ping Identity Platform instances at the same time. [1.x](https://github.com/rockcarver/frodo-lib/tree/1.x) operates using a global singleton, making it impossible to connect to more than one platform instance at a time.

#### New Library Structure

Removing the singleton pattern and introducing multi-instantiability forced a radical redesign of the core library functions while striving to maintain the basic usage pattern. The library is now exposing two main types describing its modules ([Frodo](https://rockcarver.github.io/frodo-lib/types/Reference.Frodo.html)) and state ([State](https://rockcarver.github.io/frodo-lib/types/Reference.State.html)). Each module in turn exports all its collection of functions as a type as well. Exposing the library structure as types enables auto-completion for both JS and TS developers with properly configured IDEs like Visual Studio Code or other and also serves as an abstraction layer between what the library exposes vs what and how it's implemented.

#### New `FrodoError` Class

All the errors thrown by the library are of the class `FrodoError`, introduced in 2.x. The new error class addresses the following challenges of earlier library versions:

- Allows applications using the library to determine if the error originated in the library or is an unexpected and unhandled error from deeper down the stack.

- Nesting of errors:

  When the library throws because it caught an error thrown deeper down the stack, it wraps the caught `Error` in a `FrodoError`.

- Nesting of arrays of errors

  The library supports many operation that require a number of actions to occur in a row or in parallel. Often these operations are REST API calls and any of those calls may fail for any reason. To preserve status of every operation, `FrodoError` can also wrap an array of errors, each of which may be another instance of `FrodoError` wrapping an individual or an array of errors.

- Provides a stack-like combined error message concatenating the messages of all wrapped errors and nested errors.

- Includes standardized fields to surface network errors in case the `Error` on top of the stack is an `AxiosError`.

- The new `printError` function recognizes `FrodoError` and prints a uniformly formatted expression of the error including an interpretation of the fields for network stack errors.

#### New Modules

The following modules have been updated and/or added since [1.x](https://github.com/rockcarver/frodo-lib/tree/1.x):

| Module                     | Since | Capabilities                                                                                    |
| -------------------------- | ----- | ----------------------------------------------------------------------------------------------- |
| frodo.admin                | 1.0.0 | Library of common and complex admin tasks.                                                      |
| frodo.agent                | 1.0.0 | Manage web, java, and gateway agents.                                                           |
| frodo.app                  | 2.0.0 | Manage platform applications and dependencies.                                                  |
| frodo.authn.journey        | 1.0.0 | Manage authentication journeys.                                                                 |
| frodo.authn.node           | 1.0.0 | Manage authentication nodes.                                                                    |
| frodo.authn.settings       | 2.0.0 | Manage realm-wide authentication settings.                                                      |
| frodo.authz.policy         | 1.0.0 | Manage authorization policies and dependencies.                                                 |
| frodo.authz.policySet      | 1.0.0 | Manage policy sets and dependencies.                                                            |
| frodo.authz.resourceType   | 1.0.0 | Manage resource types and dependencies.                                                         |
| frodo.cache                | 2.0.0 | Token cache management exposed through the library but primarily used internally.               |
| frodo.cloud.adminFed       | 1.0.0 | Manage PingOne Advanced Identity Cloud admin federation.                                        |
| frodo.cloud.feature        | 1.0.0 | Obtain info on PingOne Advanced Identity Cloud features.                                        |
| frodo.cloud.log            | 1.0.0 | Access PingOne Advanced Identity Cloud debug and audit logs.                                    |
| frodo.cloud.secret         | 1.0.0 | Mange secrets in PingOne Advanced Identity Cloud.                                               |
| frodo.cloud.serviceAccount | 1.0.0 | Manage service accounts in PingOne Advanced Identity Cloud.                                     |
| frodo.cloud.startup        | 1.0.0 | Apply changes to secrets and variables and restart services in PingOne Advanced Identity Cloud. |
| frodo.cloud.variable       | 1.0.0 | Manage variables in PingOne Advanced Identity Cloud.                                            |
| frodo.conn                 | 1.0.0 | Manage connection profiles.                                                                     |
| frodo.config               | 2.0.0 | Manage the whole platform configuration.                                                        |
| frodo.email.template       | 1.0.0 | Manage email templates (IDM).                                                                   |
| frodo.idm.config           | 2.0.0 | Manage any IDM configuration object.                                                            |
| frodo.idm.connector        | 2.0.0 | Manage IDM connector configuration.                                                             |
| frodo.idm.managed          | 1.0.0 | Manage IDM managed object schema (managed.json).                                                |
| frodo.idm.mapping          | 2.0.0 | Manage IDM mappings (sync.json).                                                                |
| frodo.idm.organization     | 1.0.0 | Limited Org Model management exposed through the library but primarily used internally.         |
| frodo.idm.recon            | 2.0.0 | Read, start, cancel IDM recons.                                                                 |
| frodo.idm.system           | 2.0.0 | Manage data in connected systems.                                                               |
| frodo.info                 | 1.0.0 | Obtain information about the connected instance and authenticated identity.                     |
| frodo.login                | 1.0.0 | Authenticate and obtain necessary tokens.                                                       |
| frodo.oauth2oidc.client    | 1.0.0 | Manage OAuth 2.0 clients.                                                                       |
| frodo.oauth2oidc.endpoint  | 2.0.0 | Limited OAuth 2.0 grant flows exposed through the library but primarily used internally.        |
| frodo.oauth2oidc.external  | 1.0.0 | Manage external OAuth 2.0/OIDC 1.0 (social) identity providers.                                 |
| frodo.oauth2oidc.issuer    | 2.0.0 | Manage trusted OAuth 2.0 JWT issuers.                                                           |
| frodo.oauth2oidc.provider  | 1.0.0 | Manage the realm OAuth 2.0 provider.                                                            |
| frodo.realm                | 1.0.0 | Manage realms.                                                                                  |
| frodo.saml.circlesOfTrust  | 1.0.0 | Manage SAML 2.0 circles of trust.                                                               |
| frodo.saml.entityProvider  | 1.0.0 | Manage SAML 2.0 entity providers.                                                               |
| frodo.script               | 1.0.0 | Manage access management scripts.                                                               |
| frodo.service              | 1.0.0 | Manage access management services.                                                              |
| frodo.session              | 2.0.0 | Limited session management exposed through the library but primarily used internally.           |
| frodo.state                | 1.0.0 | Manage library state.                                                                           |
| frodo.theme                | 1.0.0 | Manage platform themes (hosted pages).                                                          |
| frodo.utils.constants      | 1.0.0 | Access relevant library constants.                                                              |
| frodo.utils.jose           | 1.0.0 | Jose utility functions exposed through the library but primarily used internally.               |
| frodo.utils.json           | 1.0.0 | JSON utility functions exposed through the library but primarily used internally.               |
| frodo.utils.version        | 1.0.0 | Utility functions to obtain current library version and available released versions.            |

#### Secure Token Caching

The 2.x version of the library uses a secure token cache, which is active by default. The cache makes it so that when the `frodo.login.getTokens()` method is called, available tokens are updated in `state` from cache and if none are available, they are obtained from the instance configured in `state`. The cache is tokenized and encrypted on disk, so it persists across library instantiations. You can disable the cache by either setting the `FRODO_NO_CACHE` environment variable or by calling `state.setUseTokenCache(false)` from your application.
You can change the default location of the cache file (`~/.frodo/TokenCache.json`) by either setting the `FRODO_TOKEN_CACHE_PATH` environment variable or by calling `state.setTokenCachePath('/path/to/cache.json')`.

#### Automatic Token Refresh

The 2.x version of the library automatically refreshes session and access tokens before they expire. Combined with the new token cache, the library will maintain a set of valid tokens in `state` at all times until it is shut down. If you do not want to automatically refresh tokens, set the `autoRefresh` parameter (2nd param) of your `frodo.login.getTokens()` call to `false`.

#### Node.js Versions

- Dropped support for Node.js 14 and 16.
- Kept supporting Node.js 18.
- Added support for Node.js 20 and 22.

| Node.js |   frodo-lib 1.x    | **_frodo-lib 2.x_** |   frodo-lib 3.x    |
| :-----: | :----------------: | :-----------------: | :----------------: |
|   14    | :white_check_mark: | :heavy_minus_sign:  | :heavy_minus_sign: |
|   16    | :white_check_mark: | :heavy_minus_sign:  | :heavy_minus_sign: |
|   18    | :white_check_mark: | :white_check_mark:  | :heavy_minus_sign: |
|   20    | :heavy_minus_sign: | :white_check_mark:  | :white_check_mark: |
|   22    | :heavy_minus_sign: | :white_check_mark:  | :white_check_mark: |
|   24    | :heavy_minus_sign: | :heavy_minus_sign:  | :white_check_mark: |

### Considerations

#### Platform Passwords And Secrets

Platform passwords and secrets are configuration values that are stored encrypted as part of platform configuration. Examples are oauth2 client secrets or service account passwords.

Frodo generally doesn't export platform passwords and secrets. The platform supports configuration placeholders and environment secrets and variables allowing administrators to separate the functional configuration from sensitive secrets and variable configuration values. `frodo` assumes administrators take full advantage of these capabilities so that there is no need or expectation that exports include passwords and secrets. However, where the APIs support it, administrators can seed import data with raw secrets and `frodo` will import them.

#### Advanced Identity Cloud Environment Secrets And Variables (ESVs)

Frodo supports exporting and importing of ESV secret values. To leave stuartship of secret values with the cloud environment where they belong, frodo always encrypts values using either encryption keys from the source environment (default) or the target environment. Frodo never exports secrets in the clear.

## [2.0.0-96] - 2024-07-17

## [2.0.0-95] - 2024-07-15

## [2.0.0-94] - 2024-07-12

## [2.0.0-93] - 2024-07-10

## [2.0.0-92] - 2024-07-10

### Added

- rockcarver/frodo-cli#404: Frodo now saves the allowInsecureConnection state option in connection profiles.

### Fixed

- rockcarver/frodo-cli#400: Frodo now properly honors the allowInsecureConnection state option and allows connecting to platform instances using self-signed certificates.

## [2.0.0-91] - 2024-07-05

## [2.0.0-90] - 2024-07-05

## [2.0.0-89] - 2024-06-27

### Added

- Frodo now supports exporting (and importing) of ESV secret values. To leave stuartship of secret values with the cloud environment where they belong, frodo will always encrypt values using either encryption keys from the source environment (default) or the target environment (export option). Frodo will never export secrets in the clear. However, frodo supports importing clear values (as well as importing encrypted values).
- \#387: Support import of ESVs (variables and secrets)
- \#394: Support for `base64aes` encoding for ESV secrets

## [2.0.0-88] - 2024-06-21

### Changed

- Pipeline hygene

## [2.0.0-87] - 2024-06-20

### Changed

- \#417: Added support for node 22
- \#363: Updated information in README

## [2.0.0-86] - 2024-06-19

### Changed

- \#402: Library scripts are now treated as dependencies during script and journey exports and imports.

## [2.0.0-85] - 2024-06-11

### Changed

- Updated dependencies
- Updated examples

## [2.0.0-84] - 2024-06-11

### Changed

- Updated dependencies, in particular axios
- Pipeline changes

## [2.0.0-83] - 2024-05-20

### Fixed

- \#409: Importing applications does not import required mappings

## [2.0.0-82] - 2024-05-15

## [2.0.0-81] - 2024-05-14

## [2.0.0-80] - 2024-05-07

## [2.0.0-79] - 2024-05-02

## [2.0.0-78] - 2024-05-02

## [2.0.0-77] - 2024-04-09

### Fixed

- Improved filtering out secrets from recordings

## [2.0.0-76] - 2024-04-08

### Fixed

- \#392: Implemented error handling pattern for methods with unusual amounts of REST calls like `frodo.config.exportFullConfiguration` and `frodo.config.importFullConfiguration`

## [2.0.0-75] - 2024-03-29

### Fixed

- \#397: Service accounts now use the proper scopes when created using the `frodo conn save` command

## [2.0.0-74] - 2024-03-23

### Fixed

- \#391: Frodo now creates service accounts with all allowed scopes:
  - `fr:am:*`
  - `fr:idc:analytics:*`
  - `fr:autoaccess:*`
  - `fr:idc:certificate:*`
  - `fr:idc:certificate:read`
  - `fr:idc:content-security-policy:*`
  - `fr:idc:custom-domain:*`
  - `fr:idc:esv:*`
  - `fr:idc:esv:read`
  - `fr:idc:esv:restart`
  - `fr:idc:esv:update`
  - `fr:idm:*`
  - `fr:iga:*`
  - `fr:idc:promotion:*`
  - `fr:idc:release:*`
  - `fr:idc:sso-cookie:*`

## [2.0.0-73] - 2024-03-22

### Fixed

- \#393: Frodo now again properly imports oauth2 clients exported from an older AM version without provider overrides.
- \#390: Frodo now uses its own error type `FrodoError` for all ops layer errors.

## [2.0.0-72] - 2024-02-10

## [2.0.0-71] - 2024-02-05

## [2.0.0-70] - 2024-02-01

### Changed

- Pipeline changes

## [2.0.0-69] - 2024-02-01

### Changed

- Pipeline changes

## [2.0.0-68] - 2024-01-31

## [2.0.0-67] - 2024-01-21

## [2.0.0-66] - 2024-01-20

## [2.0.0-65] - 2024-01-20

### Added

- rockcarver/frodo-cli#360: Frodo now saves the deployment type in connection profiles.

## [2.0.0-64] - 2024-01-16

## [2.0.0-63] - 2024-01-15

### Fixed

- Polly recording names can have an optional cli parameter value as well

## [2.0.0-62] - 2024-01-13

## [2.0.0-61] - 2024-01-12

## [2.0.0-60] - 2024-01-08

### Added

- Added tests for Saml export with and without deps

### Fixed

- Saml metadata is no more considered a dependency and will always be exportd

## [2.0.0-59] - 2024-01-05

## [2.0.0-58] - 2024-01-02

## [2.0.0-57] - 2023-12-22

## [2.0.0-56] - 2023-12-22

## [2.0.0-55] - 2023-12-19

## [2.0.0-54] - 2023-12-06

## [2.0.0-53] - 2023-12-01

## [2.0.0-52] - 2023-11-29

## [2.0.0-51] - 2023-11-26

## [2.0.0-50] - 2023-11-22

## [2.0.0-49] - 2023-11-21

## [2.0.0-48] - 2023-11-04

### Added

- rockcarver/frodo-cli#217: Support for authentication settings through new `frodo.authn.settings` module.

## [2.0.0-47] - 2023-11-02

### Added

- \#53: Frodo Library now uses a file-based secure token cache to persist session and access tokens for re-use. The cached tokens are protected by the credential that was used to obtain them. Session tokens are encrypted using the hashed password as the master key, access tokens are encrypted using the hashed JWK private key as the master key. Therefore only users and processes with the correct credentials can access the tokens in the cache.
  - There is a new TokenCache module with accessible functions for frodo clients (like frodo-cli) to use.
  - The State module has been extended to host meta data like expiration time for sessions and tokens and a new boolean field indicating if the library should make use of the new token cache or not: `state.getUseTokenCache(): boolean` and `state.setUseTokenCache(useTokenCache: boolean): void`.
  - The new default behavior is to always use the new token cache.

- \#340: Frodo Library now autotomatically refreshes expired session and access tokens.
  - The new default behavior is to automatically refresh tokens. However, if an application prefers to handle that on its own, it can call the `frodo.login.getTokens()` functino with a new `autoRefresh: boolean` parameter.

### Fixed

- rockcarver/frodo-cli#316: Frodo Library now properly exports scripts referenced by the `Device Match` node if the `Use Custom Matching Script` option is selected.

## [2.0.0-46] - 2023-10-25

## [2.0.0-45] - 2023-10-23

## [2.0.0-44] - 2023-10-21

## [2.0.0-43] - 2023-10-19

## [2.0.0-42] - 2023-10-18

## [2.0.0-41] - 2023-10-17

## [2.0.0-40] - 2023-10-17

## [2.0.0-39] - 2023-10-14

## [2.0.0-38] - 2023-10-14

## [2.0.0-37] - 2023-10-11

## [2.0.0-36] - 2023-10-11

## [2.0.0-35] - 2023-10-07

## [2.0.0-34] - 2023-09-30

## [2.0.0-33] - 2023-09-29

## [2.0.0-32] - 2023-09-28

## [2.0.0-31] - 2023-09-26

## [2.0.0-30] - 2023-09-26

## [2.0.0-29] - 2023-09-25

## [2.0.0-28] - 2023-09-25

## [2.0.0-27] - 2023-09-22

## [2.0.0-26] - 2023-09-08

## [2.0.0-25] - 2023-09-02

## [2.0.0-24] - 2023-08-28

## [2.0.0-23] - 2023-08-28

## [2.0.0-22] - 2023-08-17

## [2.0.0-21] - 2023-08-16

## [2.0.0-20] - 2023-08-01

## [2.0.0-19] - 2023-07-31

## [2.0.0-18] - 2023-07-18

### Fixed

- \#272: Frodo now supports the `expressionType` property when creating ESV variables in Identity Cloud.

## [2.0.0-17] - 2023-07-18

## [2.0.0-16] - 2023-07-17

## [2.0.0-15] - 2023-07-13

## [2.0.0-14] - 2023-07-12

## [2.0.0-13] - 2023-07-08

### Added

- Usage examples in /path/to/frodo-lib/examples
  - ESM - Sample code is using ECMAScript modules
  - CJS - Sample code is using CommonJS modules

### Changed

- Fix import/require resolution issues for library users. Developers using the library can now:

  - ESM:

    Member style import any other modules from the library:

    ```javascript
    import { frodo, FrodoLib, state } from '@rockcarver/frodo-lib';
    ```

  - CJS:

    Member style require any other modules from the library"

    ```javascript
    const { frodo, state, FrodoLib } = require('@rockcarver/frodo-lib');
    ```

## [2.0.0-12] - 2023-07-05

## [2.0.0-11] - 2023-07-05

## [2.0.0-10] - 2023-06-29

## [2.0.0-9] - 2023-06-23

## [2.0.0-8] - 2023-06-22

## [2.0.0-7] - 2023-06-22

### Added

- rockcarver/frodo-cli#251: Support for Identity Cloud admin federation configuration through new module `AdminFederation`.

## [2.0.0-6] - 2023-06-21

## [2.0.0-5] - 2023-06-16

## [2.0.0-4] - 2023-06-15

## [2.0.0-3] - 2023-06-14

## [2.0.0-2] - 2023-06-12

## [2.0.0-1] - 2023-06-08

## [1.1.0] - 2023-06-30

### Added

- rockcarver/frodo-cli#251: Support for Identity Cloud admin federation configuration through new module `AdminFederation`.

## [1.0.1-1] - 2023-06-28

## [1.0.1-0] - 2023-06-22

### Added

- rockcarver/frodo-cli#251: Support for Identity Cloud admin federation configuration through new module `AdminFederation`.

## [1.0.0] - 2023-06-05

### Changed

- Promote Frodo Library 0.19.2 to 1.0.0.

## [0.19.2] - 2023-05-25

### Changed

- \#248: Frodo Library now exports all essential log api functions through the LogOps module export `Log`.

## [0.19.1] - 2023-05-21

### Added

- Support for authorization policies, policy sets, and resource types through new exported modules:
  - ResourceType
  - PolicySet
  - Policy

### Changed

- Updated dependencies
- rockcarver/frodo-cli#213: More debug logging for connection profile lookup by a unique substring. Use --debug to see the additional output. This is not yet a solution for rockcarver/frodo-cli#213 but should help identify the root cause.
- rockcarver/frodo-cli#216: More debug logging for the 2fa process and proper detection of unsupported webauthn factor.

### Fixed

- \#236: Frodo now properly handles logging in as a tenant admin when admin federation is enabled.
- \#225: Always output original log event JSON in tailLogs function (`frodo logs tail` command in the cli)
- rockcarver/frodo-cli#218: Frodo now allows 3 errors when polling for status during a `frodo esv apply` before aborting.

## [0.19.0] - 2023-05-21

### Added

- Support for authorization policies, policy sets, and resource types through new exported modules:
  - ResourceType
  - PolicySet
  - Policy

### Changed

- Updated dependencies
- rockcarver/frodo-cli#213: More debug logging for connection profile lookup by a unique substring. Use --debug to see the additional output. This is not yet a solution for rockcarver/frodo-cli#213 but should help identify the root cause.
- rockcarver/frodo-cli#216: More debug logging for the 2fa process and proper detection of unsupported webauthn factor.

### Fixed

- \#236: Frodo now properly handles logging in as a tenant admin when admin federation is enabled.
- \#225: Always output original log event JSON in tailLogs function (`frodo logs tail` command in the cli)
- rockcarver/frodo-cli#218: Frodo now allows 3 errors when polling for status during a `frodo esv apply` before aborting.

## [0.18.9-7] - 2023-05-21

## [0.18.9-6] - 2023-05-17

## [0.18.9-5] - 2023-05-17

## [0.18.9-4] - 2023-04-20

### Fixed

- \#236: Frodo now properly handles logging in as a tenant admin when admin federation is enabled.

## [0.18.9-3] - 2023-04-18

## [0.18.9-2] - 2023-04-05

## [0.18.9-1] - 2023-03-27

### Fixed

- rockcarver/frodo-cli#218: Frodo now allows 3 errors when polling for status during a `frodo esv apply` before aborting.

## [0.18.9-0] - 2023-03-23

### Changed

- rockcarver/frodo-cli#213: More debug logging for connection profile lookup by a unique substring. Use --debug to see the additional output. This is not yet a solution for rockcarver/frodo-cli#213 but should help identify the root cause.
- rockcarver/frodo-cli#216: More debug logging for the 2fa process and proper detection of unsupported webauthn factor.

## [0.18.8] - 2023-02-17

### Added

- Support for node 19.

## [0.18.7] - 2023-02-16

## [0.18.6] - 2023-02-16

### Changed

- Updated dependencies.

## [0.18.5] - 2023-02-14

### Fixed

- rockcarver/frodo-cli#196 and rockcarver/frodo-cli#197: Frodo now properly detects Encore environments as ForgeOps environments and obtains an access token for IDM APIs.

## [0.18.4] - 2023-02-11

### Fixed

- rockcarver/frodo-cli#195: Backend support to fix issue: `Authenticate.getTokens` API now supports new `forceLoginAsUser` param to force logging in as a user even if a service account is available.

## [0.18.3] - 2023-01-27

### Changed

- rockcarver/frodo-cli#192: Backend support for better error handling and reporting in frodo-cli

## [0.18.2] - 2023-01-25

### Added

- rockcarver/frodo-cli#52: Library support for script extract and watch functionality

### Fixed

- rockcarver/frodo-cli#190: Frodo now properly imports previously exported saml providers.

## [0.18.2-0] - 2023-01-24

## [0.18.1] - 2023-01-20

### Changed

- Return service account name when calling `ConnectionProfile.getConnectionProfileByHost`.
- Save missing service account name when calling `ConnectionProfile.saveConnectionProfile`.

### Fixed

- \#165: Frodo now properly lists saved connections in those circumstances where this wasn't the case.

## [0.18.1-0] - 2023-01-16

### Fixed

- \#165: Frodo now properly lists saved connections in those circumstances where this wasn't the case.

## [0.18.0] - 2023-01-13

### Added

- \#68: Support final implementation of Identity Cloud service accounts. Service accounts are the future way for applications to authenticate to Identity Cloud environments without using a personal tenant admin account. Tenant admins can create any number of service accounts and assign sets of privileges to each account. Frodo Library can create service accounts with the required privileges or can use existing service accounts.

  To create a service account use the new ServiceAccount API:

  ```js
  import { createJwkRsa, createJwks, getJwkRsaPublic } from './JoseOps';
  import {
    createServiceAccount,
    isServiceAccountsFeatureAvailable,
  } from './ServiceAccountOps';

  // check if the tenant supports service accounts
  if (isServiceAccountsFeatureAvailable()) {
    const name = 'sa';
    const description = 'service account';
    const accountStatus = 'Active';
    const scopes = ['fr:am:*', 'fr:idm:*', 'fr:idc:esv:*'];
    // create a java web key (JWK) using RSA
    const jwk = await createJwkRsa();
    // extract only the public key as a JWK from the full JWK
    const publicJwk = await getJwkRsaPublic(jwk);
    // create a java wek key set (JWKS) from the public JWK
    const jwks = await createJwks(publicJwk);
    // create service account
    const payload = await ServiceAccount.createServiceAccount(
      name,
      description,
      accountStatus,
      scopes,
      jwks
    );
    // uuid of new service account if creation succeeded
    const saId = payload._id;
  }
  ```

  To use a service account set the following state variables:

  ```js
  import { state } from '@rockcarver/frodo-lib';

  // setting both, id and jwk, instruct the library to use the service account
  state.setServiceAccountId(saId);
  state.setServiceAccountJwk(jwk);
  ```

- Add support for additional environment variables:

- `FRODO_SA_ID`: Service account's uuid. If set, must also set `FRODO_SA_JWK`.

- `FRODO_SA_JWK`: Service account's java web key (jwk) as single-line string. Jwk must contain private key! If set, must also set `FRODO_SA_ID`.

- `FRODO_AUTHENTICATION_SERVICE=journey`: Specify a login journey for frodo to use.

- `FRODO_MOCK=1`: Enable mocking. If enabled, frodo-lib replays recorded API responses instead of connecting to a platform instance.

- `FRODO_POLLY_LOG_LEVEL=info`: Frodo mock engine log level (`trace`, `debug`, `info`, `warn`, `error`, `silent`). This is helpful for troubleshooting the mock capability, only.

  Environment variables added in 0.17.1:

  - `FRODO_HOST`
  - `FRODO_REALM`
  - `FRODO_USERNAME`
  - `FRODO_PASSWORD`
  - `FRODO_SA_ID`
  - `FRODO_SA_JWK`
  - `FRODO_LOG_KEY`
  - `FRODO_LOG_SECRET`
  - `FRODO_DEBUG`

- Add new `InfoOps` module (exported as `Info`) to obtain details about the connected platform instance.

- Add support to delete IDM config entities

- Add function to check RCS status

- Add mock mode for library to allow unit testing of clients using the library, like frodo-cli. This initial release contains minimal mock data. Enable mock mode using `FRODO_MOCK=1`.

- Updated list of contributors in package.json

- More automated tests

### Changed

- Ongoing refactoring of code base:
  - Migrate automated tests from ForgeRockApiMockEngine to Polly.js and snapshots.

### Fixed

- Bug fixes

## [0.17.8-3] - 2023-01-12

## [0.17.8-2] - 2023-01-12

## [0.17.8-1] - 2023-01-12

## [0.17.8-0] - 2023-01-11

## [0.17.7] - 2023-01-11

## [0.17.6] - 2023-01-09

## [0.17.5] - 2023-01-07

## [0.17.5-0] - 2023-01-07

## [0.17.4] - 2023-01-05

## [0.17.3] - 2022-12-30

## [0.17.2] - 2022-12-26

## [0.17.2-0] - 2022-12-21

## [0.17.1] - 2022-12-18

### Added

- \#68: Support upcoming Identity Cloud service accounts. Service accounts are the future way to authenticate to Identity Cloud environments without using a personal tenant admin account. Tenant admins can create any number of service accounts and assign sets of privileges to each account. Frodo Library can create service accounts with the required privileges or can use existing service accounts.

  To create a service account use the new ServiceAccount API:

  ```js
  import { createJwkRsa, createJwks, getJwkRsaPublic } from './JoseOps';
  import {
    createServiceAccount,
    isServiceAccountsFeatureAvailable,
  } from './ServiceAccountOps';

  // check if the tenant supports service accounts
  if (isServiceAccountsFeatureAvailable()) {
    const name = 'sa';
    const description = 'service account';
    const accountStatus = 'Active';
    const scopes = ['fr:am:*', 'fr:idm:*', 'fr:idc:esv:*'];
    // create a java web key (JWK) using RSA
    const jwk = await createJwkRsa();
    // extract only the public key as a JWK from the full JWK
    const publicJwk = await getJwkRsaPublic(jwk);
    // create a java wek key set (JWKS) from the public JWK
    const jwks = await createJwks(publicJwk);
    // create service account
    const payload = await ServiceAccount.createServiceAccount(
      name,
      description,
      accountStatus,
      scopes,
      jwks
    );
    // uuid of new service account if creation succeeded
    const saId = payload._id;
  }
  ```

  To use a service account set the following state variables:

  ```js
  import { state } from '@rockcarver/frodo-lib';

  // setting both, id and jwk, instruct the library to use the service account
  state.setServiceAccountId(saId);
  state.setServiceAccountJwk(jwk);
  ```

- \#154: Frodo-specific transaction id in all API requests: `frodo-<random uuid>`

- Support AM realm and global services.

  ```js
  import { Service } from '@rockcarver/frodo-lib';

  const {
    createServiceExportTemplate,
    deleteFullServices,
    deleteFullService,
    getListOfServices,
    getFullServices,
    exportServices,
    exportService,
    importServices,
    importService,
  } = Service;
  ```

- Support import IDM configuration.

  ```js
  import { Idm } from '@rockcarver/frodo-lib';

  const { putConfigEntity } = Idm;
  ```

- \#139: Support for Agents / Gateways.

  ```js
  import { Agent } from '@rockcarver/frodo-lib';

  const {
    AGENT_TYPE_IG,
    AGENT_TYPE_JAVA,
    AGENT_TYPE_WEB,
    createAgentExportTemplate,
    getAgents,
    getIdentityGatewayAgents,
    getJavaAgents,
    getWebAgents,
    exportAgents,
    exportIdentityGatewayAgents,
    exportJavaAgents,
    exportWebAgents,
    exportAgent,
    exportIdentityGatewayAgent,
    exportJavaAgent,
    exportWebAgent,
    importAgents,
    importIdentityGatewayAgents,
    importJavaAgents,
    importWebAgents,
    importAgent,
    importIdentityGatewayAgent,
    importJavaAgent,
    importWebAgent,
  } = Agent;
  ```

- \#180: Allow all connection parameters to be supplied using environment variables for secure CI/CD:
  - `FRODO_HOST`
  - `FRODO_REALM`
  - `FRODO_USERNAME`
  - `FRODO_PASSWORD`
  - `FRODO_SA_ID`
  - `FRODO_SA_JWK`
  - `FRODO_LOG_KEY`
  - `FRODO_LOG_SECRET`
  - `FRODO_DEBUG`

- \#141: Add curlirizer support for troubleshooting. The library can output curl commands for every REST API call it makes. Clients can use this functionality by registering a curlirize handler and enabling the feature:

  ```js
  import { state } from '@rockcarver/frodo-lib';

  /**
   * Output a curlirize message
   * @param {string} message the message
   */
  export function curlirizeMessage(message) {
    if (!message) return;
    console.error(message['brightBlue']);
  }

  state.setCurlirizeHandler(curlirizeMessage);
  ```

- Added new `raw` Saml2 API functions that use the classic (pre 7.0.0) SAML REST APIs. This allows Frodo to export and import SAML entity providers from pre 7 platform instances.

  ```js
  import { Saml2 } from '@rockcarver/frodo-lib';

  const { getRawProviders, getRawProvider, putRawProvider } = Saml2;
  ```

- More automated tests

### Changed

- rockcarver/frodo-cli#110: Migrate from .frodorc to Connections.json
- Adjust default output:
  - rockcarver/frodo-cli#109: Suppress am version output
  - rockcarver/frodo-cli#102: Verbosity of connection string used
  - rockcarver/frodo-cli#106: Handle non-unique connection name used in cli
- Ongoing refactoring of code base:
  - \#133: Move cli functions from frodo-lib to frodo-cli
  - Refactored Email Template and Theme functionality in lib to remove fs operations from frodo-lib
- Updated package dependencies

### Fixed

- \#194: Default realm is not properly detected and leading to errors
- \#137: Error fetching logs with txId

## [0.17.0] - 2022-12-18 [YANKED]

## [0.16.2-20] - 2022-12-17

## [0.16.2-19] - 2022-12-14

## [0.16.2-18] - 2022-12-14

## [0.16.2-17] - 2022-12-13

## [0.16.2-16] - 2022-12-12

## [0.16.2-15] - 2022-12-10

## [0.16.2-14] - 2022-12-01

## [0.16.2-13] - 2022-11-26

## [0.16.2-12] - 2022-11-26

## [0.16.2-11] - 2022-11-22

- \#154: Add frodo specific transactionId to all API requests
- rockcarver/frodo-cli#110: Migrate from .frodorc to Connections.json
- Refactored Email Template and Theme functionality in lib to remove fs operations

## [0.16.2-10] - 2022-11-22

## [0.16.2-9] - 2022-11-21

## [0.16.2-8] - 2022-11-16

## [0.16.2-7] - 2022-11-16

## [0.16.2-6] - 2022-11-11

## [0.16.2-5] - 2022-11-10

## [0.16.2-0] - 2022-11-10

## [0.16.2-4] - 2022-11-09

## [0.16.2-3] - 2022-11-09

## [0.16.2-2] - 2022-10-28

## [0.16.2-1] - 2022-10-24

### Fixed

- \#137: Error fetching logs with txId
- rockcarver/frodo-cli#109: Suppress am version output
- rockcarver/frodo-cli#102: Verbosity of connection string used
- rockcarver/frodo-cli#106: Handle non-unique connection name used in cli

## [0.16.2-0] - 2022-10-22

## [0.16.1] - 2022-10-19

### Fixed

- rockcarver/frodo-cli#95: Error tailing logs with txId

## [0.16.1] - 2022-10-18

### Changed

- Changelog entry update to trigger minor release

## [0.16.0] - 2022-10-18

### Added

- Ability to fetch historical logs from ID Cloud

## [0.15.2] - 2022-10-17

### Added

- fileByIdTreeExportResolver now supports resolving journey files from subdirectories.

## [0.15.1] - 2022-10-16

### Added

- Backend support for rockcarver/frodo-cli#86:
  - Added field and getters/setters for outputFile to session
  - Added function to append text to file to ExportImportUtils.ts

## [0.15.0] - 2022-10-14

### Added

- rockcarver/frodo-cli#82: Added version update checking

### Changed

- Exposed more api layer modules

## [0.14.2-0] - 2022-10-11

### Added

- rockcarver/frodo-cli#82: Added version update checking

## [0.14.1] - 2022-10-11

### Changed

- Release name is now prefixed with `Frodo Libray` for clarity in notifications.

### Added

- rockcarver/frodo-cli#70: Added ability to create custom logging noise filters
- \#119, #121: Library modules can now produce verbose output Embedding code has to register a verboseHandler and enable verbose flag in session.
- \#120, #122: Library modules can now produce debug output. Embedding code has to register a debugHandler and enable debug flag in session.

### Fixed

- \#116: Frodo now properly imports themes.

## [0.14.0] - 2022-10-11

### Added

- rockcarver/frodo-cli#70: Added ability to create custom logging noise filters
- \#119, #121: Library modules can now produce verbose output Embedding code has to register a verboseHandler and enable verbose flag in session.
- \#120, #122: Library modules can now produce debug output. Embedding code has to register a debugHandler and enable debug flag in session.

### Fixed

- \#116: Frodo now properly imports themes.

## [0.13.2-0] - 2022-10-04

### Added

- rockcarver/frodo-cli#70: Added ability to create custom logging noise filters

## [0.13.1] - 2022-10-04

### Fixed

- \#113: Frodo now properly enables and disables journeys.

## [0.13.0] - 2022-10-04

### Added

- \#110: Added `enableJourney` and `disableJourney` funtions to `JourneyOps.ts` in support of new `frodo-cli` commands `frodo journey enable` and `frodo journey disable`

### Fixed

- \#109: Autonomous Access nodes are now properly classified as `premium` and `cloud`.

## [0.12.7] - 2022-10-02

### Changed

- \#107: Frodo now sets identityResource on import when the target is ID Cloud or ForgeOps but the import file was exported from a classic deployment
- Better journey import resiliency by handling `400 - invalid attribute` errors and retrying without the attributes. This is necessary to import journeys exported from a different version requiring different configuration options. Use the `--verbose` parameter to see when invalid attributes are being removed on import.

## [0.12.6] - 2022-09-30

### Added

- \#104: Enhanced `frodo journey describe` command to include more details

## [0.12.5] - 2022-09-29

### Fixed

- \#98: Frodo now properly runs `frodo idm export -A -D ./idm <host>` command
- \#100: Frodo now properly handles nested realms when specified as `/parent/child`
- \#101: Frodo now properly sets the identity resource when the realm was specified with a leading slash
- \#102: Frodo now properly replaces existing themes on import when the realm was specified with a leading slash

## [0.12.5-0] - 2022-09-19

## [0.12.4] - 2022-09-17

### Added

- Frodo now allows two new parameters when adding a connection profile:

  \--authentication-service [service] Name of the authentication service/tree to use.

  \--authentication-header-overrides [headers] Map of headers: {"host":"am.example.com:8081"}.

  These parameters are currently only supported in the `frodo conn add` command and the configuration elements will be automatically applied to commands issued using that connection profile.

      % frodo conn add https://platform.example.com:9443/am username password --authentication-service ldapService --authentication-header-overrides '{"host":"am.example.com:8081"}' -k
      ForgeOps deployment detected.
      Connected to ForgeRock Access Management 7.2.0 Build 64ef7ebc01ed3df1a1264d7b0400351bc101361f (2022-June-27 08:15)
      Saving creds in /Users/vscheuber/.frodo/.frodorc...
      Updating connection profile https://platform.example.com:9443/am
      Advanced setting: Authentication Service: ldapService
      Advanced setting: Authentication Header Overrides:
      { host: 'am.example.com:8081' }
      %

  After the connection profile is created with the additional parameters, the environment can be accessed as usual. In this case it requires the `-k` parameter for every command, as the environment uses a self-signed certificate.

      % frodo journey list platform alpha -k
      ForgeOps deployment detected.
      Connected to ForgeRock Access Management 7.2.0 Build 64ef7ebc01ed3df1a1264d7b0400351bc101361f (2022-June-27 08:15)
      Listing journeys in realm "alpha"...
      Agent
      Example
      Facebook-ProvisionIDMAccount
      Google-AnonymousUser
      Google-DynamicAccountCreation
      HmacOneTimePassword
      PersistentCookie
      PlatformForgottenUsername
      PlatformLogin
      PlatformProgressiveProfile
      PlatformRegistration
      PlatformResetPassword
      PlatformUpdatePassword
      RetryLimit
      %

### Fixed

- \#94: Frodo can now connect to improperly configured platform instances

## [0.12.3] - 2022-09-16

### Fixed

- \#92: `frodo email template list <host>` now runs properly

## [0.12.2] - 2022-09-15

### Added

- More unit and regression tests

### Changed

- Typify code and restructure api and ops layers for library use. As frodo-lib prepares to be a real library for backend use, some of the existing functions will change to cater to that new role. This is an ongoing effort over the next few patch and minor releases.

### Fixed

- \#33: Describing all journeys in a realm (`frodo journey describe <host>`) now runs properly
- \#69: AM version is now included in export meta data. This will help identify if an export is suitable for import into a target environment based on both origin and target versions.
- \#70: AM version is now stored properly in session storage
- \#71: Importing applications into Catalyst demo environments now works properly
- \#78: `frodo journey list -l <host>` now runs properly
- \#80: `frodo idp export -A <host>` now runs properly
- \#83: `frodo saml export -A <host>` now runs properly
- \#85: `frodo journey export -A <host>` now runs properly
- \#90: Exporting journeys from bravo realm of a cloud tenant now works properly

## [0.12.2-10] - 2022-09-15

## [0.12.2-9] - 2022-09-13

## [0.12.2-8] - 2022-09-12

## [0.12.2-7] - 2022-09-12

## [0.12.2-6] - 2022-09-12

## [0.12.2-5] - 2022-09-09

## [0.12.2-4] - 2022-09-09

## [0.12.2-3] - 2022-09-09

## [0.12.2-2] - 2022-09-09

## [0.12.2-1] - 2022-09-08

## [0.12.2-0] - 2022-09-02

## [0.12.1] - 2022-08-27

### Changed

- \#4: New status and progress framework (reworked Console.js to be client-independent)

### Fixed

- \#22: Fixed a pipeline issue that broke `frodo-cli` binary builds.

## [0.12.1-0] - 2022-08-27 [YANKED]

## [0.12.0] - 2022-08-27 [YANKED]

## [0.11.1-8] - 2022-08-27

### Changed

- \#19: `frodo-lib` is now a typescript project.

## [0.11.1-7] - 2022-08-21

## [0.11.1-6] - 2022-08-21

## [0.11.1-5] - 2022-08-21

## [0.11.1-4] - 2022-08-21

### Changed

- \#10: `frodo-lib` is now a hybrid npm package supporting both ES modules and CommonJS modules.

## [0.11.1-3] - 2022-08-18

## [0.11.1-2] - 2022-08-18

## [0.11.1-1] - 2022-08-18

## [0.11.1-0] - 2022-08-17

## [0.11.0] - 2022-08-16

### Changed

- \#1: Split frodo into frodo-lib and frodo-cli
- \#5: Removed all cli artifacts
- \#2: Made frodo-lib a true library
- \#3: Updated pipeline to build the library package

## [0.10.4] - 2022-08-13

### Added

- \#376: Frodo is now being published as an npm package: @rockcarver/frodo-cli.
- \#317: Binary archive names now include the release version.
- \#369: Added backwards compatibilty with node 16 and 14. Binaries are still built using the latest node version (18). Smoke tests run against all supported versions (18, 16, 14).

### Fixed

- \#368: Progress bar no longer overrides verbose output on journey import.

## [0.10.3] - 2022-08-13 [YANKED]

## [0.10.2] - 2022-08-13 [YANKED]

## [0.10.1] - 2022-08-13 [YANKED]

## [0.10.0] - 2022-08-13 [YANKED]

## [0.9.3-7] - 2022-08-13 [YANKED]

## [0.9.3-6] - 2022-08-13 [YANKED]

## [0.9.3-5] - 2022-08-13 [YANKED]

## [0.9.3-4] - 2022-08-13 [YANKED]

## [0.9.3-3] - 2022-08-13 [YANKED]

## [0.9.3-2] - 2022-08-13 [YANKED]

## [0.9.3-1] - 2022-08-13 [YANKED]

## [0.9.3-0] - 2022-08-12 [YANKED]

## [0.9.2] - 2022-08-11

### Added

- \#205: Added `--no-deps` option to `journey export`/`import` commands. This allows users to omit all external dependencies from a journey export and/or import. One use case where this comes in handy is when using frodo as a CI/CD tool to extract and deploy individual configuration artifacts and it is desirable to not mingle multiple types of configuration in a single file but keep each type of configuration in its own file for version and change control.
- Added `--verbose` option to `journey export` command.
- \#341: Added initial smoke tests to validate basic functionality.

### Changed

- \#363: Frodo now performs dependency resolution and reports unresolved dependencies on single journey imports.
- \#364: Frodo now uses a spinner and no longer a progress bar to indicate progress on single journey imports.
- Internal restructuring (#158, #159, #164, #165)
- Updated PIPELINE.md with latest pipeline changes

### Fixed

- \#359: Frodo now properly exports themes from forgeops deployments.
- \#362: Frodo now properly imports journeys with email templates.
- \#357: Frodo no longer throws an error and exits occasionally when running the `frodo log tail` command.
- \#355: Frodo now properly imports social IDPs into 7.1 environments when using the `frodo journey import` command.
- \#353: Frodo now properly imports social IDPs when using the `frodo journey import` command.
- \#351: Frodo now properly shows IDM messages using the `frodo logs tail` command.
- \#349: Frodo now properly exports journeys from classic deployments

## [0.9.2-12] - 2022-08-09

### Fixed

- \#359: Frodo now properly exports themes from forgeops deployments.

## [0.9.2-11] - 2022-08-09

### Changed

- \#363: Frodo now performs dependency resolution and reports unresolved dependencies on single journey imports.
- \#364: Frodo now uses a spinner and no longer a progress bar to indicate progress on single journey imports.

### Fixed

- \#362: Frodo now properly imports journeys with email templates.

## [0.9.2-10] - 2022-08-05

### Fixed

- \#357: Frodo no longer throws an error and exits occasionally when running the `frodo log tail` command.

## [0.9.2-9] - 2022-07-30

### Fixed

- \#355: Frodo now properly imports social IDPs into 7.1 environments when using the `frodo journey import` command.

## [0.9.2-8] - 2022-07-28

### Fixed

- \#353: Frodo now properly imports social IDPs when using the `frodo journey import` command.

## [0.9.2-7] - 2022-07-28

### Fixed

- \#351: Frodo now properly shows IDM messages using the `frodo logs tail` command.

## [0.9.2-6] - 2022-07-27

### Fixed

- \#349: Frodo now properly exports journeys from classic deployments

## [0.9.2-5] - 2022-07-23

### Changed

- Internal restructuring (#158, #159, #164, #165)

## [0.9.2-4] - 2022-07-22

### Added

- \#341: Added initial smoke tests to validate basic functionality

### Changed

- Updated PIPELINE.md with latest pipeline changes

## [0.9.2-3] - 2022-07-22 [YANKED]

## [0.9.2-2] - 2022-07-22 [YANKED]

## [0.9.2-1] - 2022-07-22 [YANKED]

## [0.9.2-0] - 2022-07-22 [YANKED]

## [0.9.1] - 2022-07-21

### Added

- \#311: Added explicit support for network proxies (`HTTPS_PROXY=<protocol>://<host>:<port>`)
  Frodo now supports using system enviroment variable `HTTPS_PROXY` (and `HTTP_PROXY`) to connect through a network proxy.

### Changed

- Changes to `frodo realm describe` command:
  - The realm argument now exclusively determines the realm
  - Removed `-n`/`--name` parameter
- Internal restructuring (#167)

### Fixed

- \#329: Fixed help info for `esv apply` command
- \#335: Fixed error when running `idm list` command
- \#338: Frodo now successfully authenticates with or without using a proxy

## [0.9.1-1] - 2022-07-21

### Fixed

- \#338: Frodo now successfully authenticates with or without using a proxy

## [0.9.1-0] - 2022-07-21 [YANKED]

## [0.9.0] - 2022-07-21 [YANKED]

## [0.8.2] - 2022-07-17

### Changed

- Changed `idm` sub-commands to align with other commands:
  - The sub-commands `export`, `exportAll`, and `exportAllRaw` have been collapsed into one: `export`
    - `idm export -A` (`--all-separate`) is now the way to export all idm configuration.
      - Options `-e` and `-E` select old `exportAll` functionality with variable replacement and filtering
      - Omitting options `-e` and `-E`, selects the old `exportAllRaw` functionality without variable replacement and without filtering
  - Renamed sample resource files for `idm export` command:
    - `<frodo home>/resources/sampleEntitiesFile.json`
    - `<frodo home>/resources/sampleEnvFile.env`
  - The `-N`/`--name` option of the count command has been renamed to `-m`/`--managed-object`
- Internal restructuring (#137)

### Fixed

- \#325: Frodo now gracefully reports and skips node types causing errors during pruning
- \#331: Frodo now correctly counts managed objects when using the `idm count` command

## [0.8.2-1] - 2022-07-16

### Fixed

- \#325: Frodo now gracefully reports and skips node types causing errors during pruning

## [0.8.2-0] - 2022-07-16 [YANKED]

## [0.8.1] - 2022-07-15

### Added

- New `-l`/`--long` option to script list command

### Changed

- Changed default behavior of `frodo conn add` to validate connection details by default and renamed parameter from `--validate` to `--no-validate` to allow disabling validation
- Internal restructuring (#169)

### Fixed

- \#324: Frodo now includes themes assigned at journey level in journey exports

## [0.8.1-0] - 2022-07-14 [YANKED]

## [0.8.0] - 2022-07-13

### Added

- \#320: Frodo now identifies itself through the User-Agent header `<name>/<version>` (e.g. `frodo/0.7.1-1`)

### Changed

- Renamed `realm details` to `realm describe` but registered `realm details` as an alias for backwards compatibility
- Changes to application command
  - Renamed command to `app` but registered `application` as an alias for backwards compatibility
  - Renamed option `-i`/`--id` to `-i`/`--app-id`. Short version is not impacted by rename.
- Internal restructuring (#133, #134, #141 #142, #146)

### Fixed

- \#319: frodo admin create-oauth2-client-with-admin-privileges --llt properly handles name collisions

## [0.7.1-1] - 2022-07-11

## [0.7.1-0] - 2022-07-10

## [0.7.0] - 2022-07-10

### Added

- CHANGELOG.md
- `conn describe` command to describe connection profiles
  - `--show-secrets` option to `conn describe` command to show clear-text secrets
- `--validate` option to `conn add` command to validate credentials before adding

### Changed

- Adapted true semantic versioning
- Pipeline changes
  - Automated updating changelog using keep a changelog format in CHANGELOG.md
  - Automated version bump (SemVer format) using PR comments to trigger prerelease, patch, minor, or major bumps
  - Automated release notes extraction from CHANGELOG.md
  - Automated GitHub release creation
  - Renamed frodo.yml to pipeline.yml
- Renamed connections command to `conn` with aliases `connection` and `connections` for backwards compatibility
- Internal restructuring (#160, #135)

### Fixed

- \#280: Fixed missing -k/--insecure param in application sub-commands #280
- \#310: No longer storing connection profiles unless explicitly instructed to

## [0.6.4-4] - 2022-07-10 [YANKED]

## [0.6.4-3] - 2022-07-09 [YANKED]

## [0.6.4-2] - 2022-07-09 [YANKED]

## [0.6.4-1] - 2022-07-09 [YANKED]

## [0.6.4-0] - 2022-07-09 [YANKED]

## [0.6.3] - 2022-07-08 [YANKED]

## 0.6.3-alpha.1 - 0.6.3-alpha.51 [YANKED]

## 0.6.2 [YANKED]

## 0.6.1 alpha 26 - 2022-06-28

### Changed

- Changed archive step of Windows binary build to use 7zip

## 0.6.1 alpha 22 - 0.6.1 alpha 25 [YANKED]

## 0.6.1 alpha 21 - 2022-06-27

### Added

- Added theme delete command
- Theme list e2e tests
- Theme delete e2e tests
- Added esv command
  - esv secret - Manage secrets.
  - esv variable - Manage variables.
  - esv apply - Apply pending changes.
- Updated all dependencies to the latest versions

### Changed

- Moved secret command under new esv command

## 0.6.1 alpha 20 - 2022-06-23

### Added

- Added journey delete command
- journey list e2e tests
- journey delete e2e tests

### Changed

- Allow progressbar output to be captured in redirects

### Fixed

- Journey import fixes
- Journey export bug fix
- Fix theme import issues when using /alpha or /bravo instead of alpha or bravo
- Fix admin create-oauth2-client-with-admin-privileges command

## 0.6.1 alpha 19 - 2022-06-14

### Added

- First stab at e2e testing of journey command
- saml command enhancements

### Fixed

- Detect and remove invalid tree attributes on import
- Fixed issue where overriding deployment type would fail to detect the default realm
- Fix theme import -A

## 0.6.1 alpha 18 - 2022-06-10

### Added

- \--txid parameter with the logs commands to filter log output by transactionId

### Fixed

- Bug in idm exportAllRaw

## 0.6.1 alpha 17 - 2022-06-08

### Added

- New saml command to manage entity providers and circles of trust

### Changed

- Updates to journey export/import commands
  - Support for social identity providers
  - Support for themes
  - Support for SAML entity providers
  - Support for SAML circles of trust
  - Breaking changes in journey sub-commands
    - export
      - \-t/--tree renamed to -i/--journey-id
    - import
      - \-t/--tree renamed to -i/--journey-id
      - \-i/--journey-id is now only used to select the journey to import if there are multiple journeys in the import file
      - \-n (No re-UUID) removed
      - new flag --re-uuid with inversed behavior of removed -n flag. Frodo by default no longer generates new UUIDs for nodes on import
- Scalability enhancements to journey prune command. The changes allow the prune command to scale to many thousands of orphaned node configuration objects in an AM instance
- Updated readme
- Miscellaneous bug fixes

## 0.6.1 alpha 14 - 0.6.1 alpha 16 [YANKED]

## 0.6.1 alpha 13 - 2022-05-20

### Added

- New script command to export and import scripts
- New email_templates command to manage email templates
- New application command to export and import oauth2 clients
- New realm command to manage realms
- New secret command to manage Identity Cloud secrets
- New theme command to manage hosted pages UI themes
- New admin command to perform advanced administrative tasks
- Encrypt the password value in the connection profile
- Added progress bars/spinners for long running operations
- Added version option -v, --version
- Auto provisioning of log API keys
- Added initial unit testing

### Changed

- Improved performance of journey command (multi-threading)
- Consolidated settings under one folder (~/.frodo)
- Proposed new code formatting (prettier) and style (eslint) rules
- Updated readme
- Update to node 18

### Fixed

- Fixed problem with adding connection profiles
- Miscellaneous bug fixes

[v5.0.0]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-112...v5.0.0
[v5.0.0-112]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-111...v5.0.0-112
[v5.0.0-111]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-110...v5.0.0-111
[v5.0.0-110]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-109...v5.0.0-110
[v5.0.0-109]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-108...v5.0.0-109
[v5.0.0-108]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-107...v5.0.0-108
[v5.0.0-107]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-106...v5.0.0-107
[v5.0.0-106]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-105...v5.0.0-106
[v5.0.0-105]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-104...v5.0.0-105
[v5.0.0-104]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-103...v5.0.0-104
[v5.0.0-103]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-102...v5.0.0-103
[v5.0.0-102]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-101...v5.0.0-102
[v5.0.0-101]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-100...v5.0.0-101
[v5.0.0-100]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-99...v5.0.0-100
[v5.0.0-99]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-98...v5.0.0-99
[v5.0.0-98]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-97...v5.0.0-98
[v5.0.0-97]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-96...v5.0.0-97
[v5.0.0-96]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-95...v5.0.0-96
[v5.0.0-95]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-94...v5.0.0-95
[v5.0.0-94]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-93...v5.0.0-94
[v5.0.0-93]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-92...v5.0.0-93
[v5.0.0-92]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-91...v5.0.0-92
[v5.0.0-91]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-90...v5.0.0-91
[v5.0.0-90]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-89...v5.0.0-90
[v5.0.0-89]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-88...v5.0.0-89
[v5.0.0-88]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-87...v5.0.0-88
[v5.0.0-87]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-86...v5.0.0-87
[v5.0.0-86]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-85...v5.0.0-86
[v5.0.0-85]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-84...v5.0.0-85
[v5.0.0-84]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-83...v5.0.0-84
[v5.0.0-83]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-82...v5.0.0-83
[v5.0.0-82]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-81...v5.0.0-82
[v5.0.0-81]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-80...v5.0.0-81
[v5.0.0-80]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-79...v5.0.0-80
[v5.0.0-79]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-78...v5.0.0-79
[v5.0.0-78]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-77...v5.0.0-78
[v5.0.0-77]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-76...v5.0.0-77
[v5.0.0-76]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-75...v5.0.0-76
[v5.0.0-75]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-74...v5.0.0-75
[v5.0.0-74]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-73...v5.0.0-74
[v5.0.0-73]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-72...v5.0.0-73
[v5.0.0-72]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-71...v5.0.0-72
[v5.0.0-71]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-70...v5.0.0-71
[v5.0.0-70]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-69...v5.0.0-70
[v5.0.0-69]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-68...v5.0.0-69
[v5.0.0-68]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-67...v5.0.0-68
[v5.0.0-67]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-66...v5.0.0-67
[v5.0.0-66]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-65...v5.0.0-66
[v5.0.0-65]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-64...v5.0.0-65
[v5.0.0-64]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-63...v5.0.0-64
[v5.0.0-63]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-62...v5.0.0-63
[v5.0.0-62]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-61...v5.0.0-62
[v5.0.0-61]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-60...v5.0.0-61
[v5.0.0-60]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-59...v5.0.0-60
[v5.0.0-59]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-58...v5.0.0-59
[v5.0.0-58]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-57...v5.0.0-58
[v5.0.0-57]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-56...v5.0.0-57
[v5.0.0-56]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-55...v5.0.0-56
[v5.0.0-55]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-54...v5.0.0-55
[v5.0.0-54]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-53...v5.0.0-54
[v5.0.0-53]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-52...v5.0.0-53
[v5.0.0-52]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-51...v5.0.0-52
[v5.0.0-51]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-50...v5.0.0-51
[v5.0.0-50]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-49...v5.0.0-50
[v5.0.0-49]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-48...v5.0.0-49
[v5.0.0-48]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-47...v5.0.0-48
[v5.0.0-47]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-46...v5.0.0-47
[v5.0.0-46]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-45...v5.0.0-46
[v5.0.0-45]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-44...v5.0.0-45
[v5.0.0-44]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-43...v5.0.0-44
[v5.0.0-43]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-42...v5.0.0-43
[v5.0.0-42]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-41...v5.0.0-42
[v5.0.0-41]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-40...v5.0.0-41
[v5.0.0-40]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-39...v5.0.0-40
[v5.0.0-39]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-38...v5.0.0-39
[v5.0.0-38]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-37...v5.0.0-38
[v5.0.0-37]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-36...v5.0.0-37
[v5.0.0-36]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-35...v5.0.0-36
[v5.0.0-35]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-34...v5.0.0-35
[v5.0.0-33]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-32...v5.0.0-33
[v5.0.0-32]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-31...v5.0.0-32
[v5.0.0-31]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-30...v5.0.0-31
[v5.0.0-30]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-29...v5.0.0-30
[v5.0.0-29]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-28...v5.0.0-29
[v5.0.0-28]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-27...v5.0.0-28
[v5.0.0-27]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-26...v5.0.0-27
[v5.0.0-26]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-25...v5.0.0-26
[v5.0.0-25]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-24...v5.0.0-25
[v5.0.0-24]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-23...v5.0.0-24
[v5.0.0-23]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-22...v5.0.0-23
[v5.0.0-22]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-21...v5.0.0-22
[v5.0.0-21]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-20...v5.0.0-21
[v5.0.0-20]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-19...v5.0.0-20
[v5.0.0-19]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-18...v5.0.0-19
[v5.0.0-17]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-16...v5.0.0-17
[v5.0.0-16]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-15...v5.0.0-16
[v5.0.0-15]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-14...v5.0.0-15
[v5.0.0-14]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-13...v5.0.0-14
[v5.0.0-13]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-12...v5.0.0-13
[v5.0.0-12]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-11...v5.0.0-12
[v5.0.0-11]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-10...v5.0.0-11
[v5.0.0-10]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-9...v5.0.0-10
[v5.0.0-9]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-8...v5.0.0-9
[v5.0.0-8]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-7...v5.0.0-8
[v5.0.0-7]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-6...v5.0.0-7
[v5.0.0-6]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-5...v5.0.0-6
[v5.0.0-5]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-4...v5.0.0-5
[v5.0.0-4]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-3...v5.0.0-4
[v5.0.0-3]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-2...v5.0.0-3
[v5.0.0-2]: https://github.com/rockcarver/frodo-lib/compare/v5.0.0-1...v5.0.0-2
[v5.0.0-1]: https://github.com/rockcarver/frodo-lib/compare/v4.12.0...v5.0.0-1
[v4.12.0]: https://github.com/rockcarver/frodo-lib/compare/v4.11.1...v4.12.0
[v4.11.1]: https://github.com/rockcarver/frodo-lib/compare/v4.11.0...v4.11.1
[v4.11.0]: https://github.com/rockcarver/frodo-lib/compare/v4.10.0...v4.11.0
[v4.9.4]: https://github.com/rockcarver/frodo-lib/compare/v4.9.3...v4.9.4
[v4.9.3]: https://github.com/rockcarver/frodo-lib/compare/v4.9.2...v4.9.3
[v4.9.2]: https://github.com/rockcarver/frodo-lib/compare/v4.9.1...v4.9.2
[v4.9.1]: https://github.com/rockcarver/frodo-lib/compare/v4.9.0...v4.9.1
[v4.9.0]: https://github.com/rockcarver/frodo-lib/compare/v4.8.6...v4.9.0
[v4.8.6]: https://github.com/rockcarver/frodo-lib/compare/v4.8.6-1...v4.8.6
[v4.8.6-1]: https://github.com/rockcarver/frodo-lib/compare/v4.8.5...v4.8.6-1
[unreleased]: https://github.com/rockcarver/frodo-lib/compare/v4.1.3-0...HEAD
[4.1.3-0]: https://github.com/rockcarver/frodo-lib/compare/v4.1.2...v4.1.3-0
[4.1.2]: https://github.com/rockcarver/frodo-lib/compare/v4.1.1...v4.1.2
[4.1.1]: https://github.com/rockcarver/frodo-lib/compare/v4.1.1-3...v4.1.1
[4.1.1-3]: https://github.com/rockcarver/frodo-lib/compare/v4.1.1-2...v4.1.1-3
[4.1.1-2]: https://github.com/rockcarver/frodo-lib/compare/v4.1.1-1...v4.1.1-2
[4.1.1-1]: https://github.com/rockcarver/frodo-lib/compare/v4.1.1-0...v4.1.1-1
[4.1.1-0]: https://github.com/rockcarver/frodo-lib/compare/v4.1.0...v4.1.1-0
[4.1.0]: https://github.com/rockcarver/frodo-lib/compare/v4.0.2-0...v4.1.0
[4.0.2-0]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1...v4.0.2-0
[4.0.1]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-6...v4.0.1
[4.0.1-6]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-5...v4.0.1-6
[4.0.1-5]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-4...v4.0.1-5
[4.0.1-4]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-3...v4.0.1-4
[4.0.1-3]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-2...v4.0.1-3
[4.0.1-2]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-1...v4.0.1-2
[4.0.1-1]: https://github.com/rockcarver/frodo-lib/compare/v4.0.1-0...v4.0.1-1
[4.0.1-0]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0...v4.0.1-0
[4.0.0]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-48...v4.0.0
[4.0.0-48]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-47...v4.0.0-48
[4.0.0-47]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-46...v4.0.0-47
[4.0.0-46]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-45...v4.0.0-46
[4.0.0-45]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-44...v4.0.0-45
[4.0.0-44]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-43...v4.0.0-44
[4.0.0-43]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-42...v4.0.0-43
[4.0.0-42]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-41...v4.0.0-42
[4.0.0-41]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-40...v4.0.0-41
[4.0.0-40]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-39...v4.0.0-40
[4.0.0-39]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-38...v4.0.0-39
[4.0.0-38]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-37...v4.0.0-38
[4.0.0-37]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-36...v4.0.0-37
[4.0.0-36]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-35...v4.0.0-36
[4.0.0-35]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-34...v4.0.0-35
[4.0.0-34]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-33...v4.0.0-34
[4.0.0-33]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-32...v4.0.0-33
[4.0.0-32]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-31...v4.0.0-32
[4.0.0-31]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-30...v4.0.0-31
[4.0.0-30]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-29...v4.0.0-30
[4.0.0-29]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-28...v4.0.0-29
[4.0.0-28]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-27...v4.0.0-28
[4.0.0-27]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-26...v4.0.0-27
[4.0.0-26]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-25...v4.0.0-26
[4.0.0-25]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-24...v4.0.0-25
[4.0.0-24]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-23...v4.0.0-24
[4.0.0-23]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-22...v4.0.0-23
[4.0.0-22]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-21...v4.0.0-22
[4.0.0-21]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-20...v4.0.0-21
[4.0.0-20]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-19...v4.0.0-20
[4.0.0-19]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-18...v4.0.0-19
[4.0.0-18]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-17...v4.0.0-18
[4.0.0-17]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-16...v4.0.0-17
[4.0.0-16]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-15...v4.0.0-16
[4.0.0-15]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-14...v4.0.0-15
[4.0.0-14]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-13...v4.0.0-14
[4.0.0-13]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-12...v4.0.0-13
[4.0.0-12]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-11...v4.0.0-12
[4.0.0-11]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-10...v4.0.0-11
[4.0.0-10]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-9...v4.0.0-10
[4.0.0-9]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-8...v4.0.0-9
[4.0.0-8]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-7...v4.0.0-8
[4.0.0-7]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-6...v4.0.0-7
[4.0.0-6]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-5...v4.0.0-6
[4.0.0-5]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-4...v4.0.0-5
[4.0.0-4]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-3...v4.0.0-4
[4.0.0-3]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-2...v4.0.0-3
[4.0.0-2]: https://github.com/rockcarver/frodo-lib/compare/v4.0.0-1...v4.0.0-2
[4.0.0-1]: https://github.com/rockcarver/frodo-lib/compare/v3.3.6-1...v4.0.0-1
[3.3.6-1]: https://github.com/rockcarver/frodo-lib/compare/v3.3.6-0...v3.3.6-1
[3.3.6-0]: https://github.com/rockcarver/frodo-lib/compare/v3.3.5...v3.3.6-0
[3.3.5]: https://github.com/rockcarver/frodo-lib/compare/v3.3.4...v3.3.5
[3.3.4]: https://github.com/rockcarver/frodo-lib/compare/v3.3.4-0...v3.3.4
[3.3.4-0]: https://github.com/rockcarver/frodo-lib/compare/v3.3.3...v3.3.4-0
[3.3.3]: https://github.com/rockcarver/frodo-lib/compare/v3.3.2...v3.3.3
[3.3.2]: https://github.com/rockcarver/frodo-lib/compare/v3.3.1...v3.3.2
[3.3.1]: https://github.com/rockcarver/frodo-lib/compare/v3.3.0...v3.3.1
[3.3.0]: https://github.com/rockcarver/frodo-lib/compare/v3.2.0...v3.3.0
[3.2.0]: https://github.com/rockcarver/frodo-lib/compare/v3.1.1-0...v3.2.0
[3.1.1-0]: https://github.com/rockcarver/frodo-lib/compare/v3.1.0...v3.1.1-0
[3.1.0]: https://github.com/rockcarver/frodo-lib/compare/v3.0.4-2...v3.1.0
[3.0.4-2]: https://github.com/rockcarver/frodo-lib/compare/v3.0.4-1...v3.0.4-2
[3.0.4-1]: https://github.com/rockcarver/frodo-lib/compare/v3.0.4-0...v3.0.4-1
[3.0.4-0]: https://github.com/rockcarver/frodo-lib/compare/v3.0.3...v3.0.4-0
[3.0.3]: https://github.com/rockcarver/frodo-lib/compare/v3.0.2...v3.0.3
[3.0.2]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1...v3.0.2
[3.0.1]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-7...v3.0.1
[3.0.1-7]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-6...v3.0.1-7
[3.0.1-6]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-5...v3.0.1-6
[3.0.1-5]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-4...v3.0.1-5
[3.0.1-4]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-3...v3.0.1-4
[3.0.1-3]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-2...v3.0.1-3
[3.0.1-2]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-1...v3.0.1-2
[3.0.1-1]: https://github.com/rockcarver/frodo-lib/compare/v3.0.1-0...v3.0.1-1
[3.0.1-0]: https://github.com/rockcarver/frodo-lib/compare/v3.0.0...v3.0.1-0
[3.0.0]: https://github.com/rockcarver/frodo-lib/compare/v2.3.1-0...v3.0.0
[2.3.1-0]: https://github.com/rockcarver/frodo-lib/compare/v2.3.0...v2.3.1-0
[2.3.0]: https://github.com/rockcarver/frodo-lib/compare/v2.2.1-0...v2.3.0
[2.2.1-0]: https://github.com/rockcarver/frodo-lib/compare/v2.2.0...v2.2.1-0
[2.2.0]: https://github.com/rockcarver/frodo-lib/compare/v2.1.2-0...v2.2.0
[2.1.2-0]: https://github.com/rockcarver/frodo-lib/compare/v2.1.1...v2.1.2-0
[2.1.1]: https://github.com/rockcarver/frodo-lib/compare/v2.1.1-0...v2.1.1
[2.1.1-0]: https://github.com/rockcarver/frodo-lib/compare/v2.1.0...v2.1.1-0
[2.1.0]: https://github.com/rockcarver/frodo-lib/compare/v2.0.4...v2.1.0
[2.0.4]: https://github.com/rockcarver/frodo-lib/compare/v2.0.4-0...v2.0.4
[2.0.4-0]: https://github.com/rockcarver/frodo-lib/compare/v2.0.3...v2.0.4-0
[2.0.3]: https://github.com/rockcarver/frodo-lib/compare/v2.0.2...v2.0.3
[2.0.2]: https://github.com/rockcarver/frodo-lib/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/rockcarver/frodo-lib/compare/v2.0.1-2...v2.0.1
[2.0.1-2]: https://github.com/rockcarver/frodo-lib/compare/v2.0.1-1...v2.0.1-2
[2.0.1-1]: https://github.com/rockcarver/frodo-lib/compare/v2.0.1-0...v2.0.1-1
[2.0.1-0]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0...v2.0.1-0
[2.0.0]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-96...v2.0.0
[2.0.0-96]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-95...v2.0.0-96
[2.0.0-95]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-94...v2.0.0-95
[2.0.0-94]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-93...v2.0.0-94
[2.0.0-93]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-92...v2.0.0-93
[2.0.0-92]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-91...v2.0.0-92
[2.0.0-91]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-90...v2.0.0-91
[2.0.0-90]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-89...v2.0.0-90
[2.0.0-89]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-88...v2.0.0-89
[2.0.0-88]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-87...v2.0.0-88
[2.0.0-87]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-86...v2.0.0-87
[2.0.0-86]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-85...v2.0.0-86
[2.0.0-85]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-84...v2.0.0-85
[2.0.0-84]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-83...v2.0.0-84
[2.0.0-83]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-82...v2.0.0-83
[2.0.0-82]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-81...v2.0.0-82
[2.0.0-81]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-80...v2.0.0-81
[2.0.0-80]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-79...v2.0.0-80
[2.0.0-79]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-78...v2.0.0-79
[2.0.0-78]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-77...v2.0.0-78
[2.0.0-77]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-76...v2.0.0-77
[2.0.0-76]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-75...v2.0.0-76
[2.0.0-75]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-74...v2.0.0-75
[2.0.0-74]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-73...v2.0.0-74
[2.0.0-73]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-72...v2.0.0-73
[2.0.0-72]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-71...v2.0.0-72
[2.0.0-71]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-70...v2.0.0-71
[2.0.0-70]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-69...v2.0.0-70
[2.0.0-69]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-68...v2.0.0-69
[2.0.0-68]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-67...v2.0.0-68
[2.0.0-67]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-66...v2.0.0-67
[2.0.0-66]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-65...v2.0.0-66
[2.0.0-65]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-64...v2.0.0-65
[2.0.0-64]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-63...v2.0.0-64
[2.0.0-63]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-62...v2.0.0-63
[2.0.0-62]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-61...v2.0.0-62
[2.0.0-61]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-60...v2.0.0-61
[2.0.0-60]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-59...v2.0.0-60
[2.0.0-59]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-58...v2.0.0-59
[2.0.0-58]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-57...v2.0.0-58
[2.0.0-57]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-56...v2.0.0-57
[2.0.0-56]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-55...v2.0.0-56
[2.0.0-55]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-54...v2.0.0-55
[2.0.0-54]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-53...v2.0.0-54
[2.0.0-53]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-52...v2.0.0-53
[2.0.0-52]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-51...v2.0.0-52
[2.0.0-51]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-50...v2.0.0-51
[2.0.0-50]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-49...v2.0.0-50
[2.0.0-49]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-48...v2.0.0-49
[2.0.0-48]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-47...v2.0.0-48
[2.0.0-47]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-46...v2.0.0-47
[2.0.0-46]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-45...v2.0.0-46
[2.0.0-45]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-44...v2.0.0-45
[2.0.0-44]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-43...v2.0.0-44
[2.0.0-43]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-42...v2.0.0-43
[2.0.0-42]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-41...v2.0.0-42
[2.0.0-41]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-40...v2.0.0-41
[2.0.0-40]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-39...v2.0.0-40
[2.0.0-39]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-38...v2.0.0-39
[2.0.0-38]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-37...v2.0.0-38
[2.0.0-37]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-36...v2.0.0-37
[2.0.0-36]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-35...v2.0.0-36
[2.0.0-35]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-34...v2.0.0-35
[2.0.0-34]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-33...v2.0.0-34
[2.0.0-33]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-32...v2.0.0-33
[2.0.0-32]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-31...v2.0.0-32
[2.0.0-31]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-30...v2.0.0-31
[2.0.0-30]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-29...v2.0.0-30
[2.0.0-29]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-28...v2.0.0-29
[2.0.0-28]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-27...v2.0.0-28
[2.0.0-27]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-26...v2.0.0-27
[2.0.0-26]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-25...v2.0.0-26
[2.0.0-25]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-24...v2.0.0-25
[2.0.0-24]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-23...v2.0.0-24
[2.0.0-23]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-22...v2.0.0-23
[2.0.0-22]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-21...v2.0.0-22
[2.0.0-21]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-20...v2.0.0-21
[2.0.0-20]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-19...v2.0.0-20
[2.0.0-19]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-18...v2.0.0-19
[2.0.0-18]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-17...v2.0.0-18
[2.0.0-17]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-16...v2.0.0-17
[2.0.0-16]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-15...v2.0.0-16
[2.0.0-15]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-14...v2.0.0-15
[2.0.0-14]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-13...v2.0.0-14
[2.0.0-13]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-12...v2.0.0-13
[2.0.0-12]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-11...v2.0.0-12
[2.0.0-11]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-10...v2.0.0-11
[2.0.0-10]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-9...v2.0.0-10
[2.0.0-9]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-8...v2.0.0-9
[2.0.0-8]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-7...v2.0.0-8
[2.0.0-7]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-6...v2.0.0-7
[2.0.0-6]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-5...v2.0.0-6
[2.0.0-5]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-4...v2.0.0-5
[2.0.0-4]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-3...v2.0.0-4
[2.0.0-3]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-2...v2.0.0-3
[2.0.0-2]: https://github.com/rockcarver/frodo-lib/compare/v2.0.0-1...v2.0.0-2
[2.0.0-1]: https://github.com/rockcarver/frodo-lib/compare/v0.19.2...v2.0.0-1
[1.1.0]: https://github.com/rockcarver/frodo-lib/compare/v1.0.1-1...v1.1.0
[1.0.1-1]: https://github.com/rockcarver/frodo-lib/compare/v1.0.1-0...v1.0.1-1
[1.0.1-0]: https://github.com/rockcarver/frodo-lib/compare/v1.0.0...v1.0.1-0
[1.0.0]: https://github.com/rockcarver/frodo-lib/compare/v0.19.2...v1.0.0
[0.19.2]: https://github.com/rockcarver/frodo-lib/compare/v0.19.1...v0.19.2
[0.19.1]: https://github.com/rockcarver/frodo-lib/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-7...v0.19.0
[0.18.9-7]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-6...v0.18.9-7
[0.18.9-6]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-5...v0.18.9-6
[0.18.9-5]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-4...v0.18.9-5
[0.18.9-4]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-3...v0.18.9-4
[0.18.9-3]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-2...v0.18.9-3
[0.18.9-2]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-1...v0.18.9-2
[0.18.9-1]: https://github.com/rockcarver/frodo-lib/compare/v0.18.9-0...v0.18.9-1
[0.18.9-0]: https://github.com/rockcarver/frodo-lib/compare/v0.18.8...v0.18.9-0
[0.18.8]: https://github.com/rockcarver/frodo-lib/compare/v0.18.7...v0.18.8
[0.18.7]: https://github.com/rockcarver/frodo-lib/compare/v0.18.6...v0.18.7
[0.18.6]: https://github.com/rockcarver/frodo-lib/compare/v0.18.5...v0.18.6
[0.18.5]: https://github.com/rockcarver/frodo-lib/compare/v0.18.4...v0.18.5
[0.18.4]: https://github.com/rockcarver/frodo-lib/compare/v0.18.3...v0.18.4
[0.18.3]: https://github.com/rockcarver/frodo-lib/compare/v0.18.2...v0.18.3
[0.18.2]: https://github.com/rockcarver/frodo-lib/compare/v0.18.2-0...v0.18.2
[0.18.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.18.1...v0.18.2-0
[0.18.1]: https://github.com/rockcarver/frodo-lib/compare/v0.18.1-0...v0.18.1
[0.18.1-0]: https://github.com/rockcarver/frodo-lib/compare/v0.18.0...v0.18.1-0
[0.18.0]: https://github.com/rockcarver/frodo-lib/compare/v0.17.8-3...v0.18.0
[0.17.8-3]: https://github.com/rockcarver/frodo-lib/compare/v0.17.8-2...v0.17.8-3
[0.17.8-2]: https://github.com/rockcarver/frodo-lib/compare/v0.17.8-1...v0.17.8-2
[0.17.8-1]: https://github.com/rockcarver/frodo-lib/compare/v0.17.8-0...v0.17.8-1
[0.17.8-0]: https://github.com/rockcarver/frodo-lib/compare/v0.17.7...v0.17.8-0
[0.17.7]: https://github.com/rockcarver/frodo-lib/compare/v0.17.6...v0.17.7
[0.17.6]: https://github.com/rockcarver/frodo-lib/compare/v0.17.5...v0.17.6
[0.17.5]: https://github.com/rockcarver/frodo-lib/compare/v0.17.5-0...v0.17.5
[0.17.5-0]: https://github.com/rockcarver/frodo-lib/compare/v0.17.4...v0.17.5-0
[0.17.4]: https://github.com/rockcarver/frodo-lib/compare/v0.17.3...v0.17.4
[0.17.3]: https://github.com/rockcarver/frodo-lib/compare/v0.17.2...v0.17.3
[0.17.2]: https://github.com/rockcarver/frodo-lib/compare/v0.17.2-0...v0.17.2
[0.17.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.17.1...v0.17.2-0
[0.17.1]: https://github.com/rockcarver/frodo-lib/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-20...v0.17.0
[0.16.2-20]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-19...v0.16.2-20
[0.16.2-19]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-18...v0.16.2-19
[0.16.2-18]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-17...v0.16.2-18
[0.16.2-17]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-16...v0.16.2-17
[0.16.2-16]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-15...v0.16.2-16
[0.16.2-15]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-14...v0.16.2-15
[0.16.2-14]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-13...v0.16.2-14
[0.16.2-13]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-12...v0.16.2-13
[0.16.2-12]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-11...v0.16.2-12
[0.16.2-11]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-10...v0.16.2-11
[0.16.2-10]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-9...v0.16.2-10
[0.16.2-9]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-8...v0.16.2-9
[0.16.2-8]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-7...v0.16.2-8
[0.16.2-7]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-6...v0.16.2-7
[0.16.2-6]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-5...v0.16.2-6
[0.16.2-5]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-0...v0.16.2-5
[0.16.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-4...v0.16.2-0
[0.16.2-4]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-3...v0.16.2-4
[0.16.2-3]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-2...v0.16.2-3
[0.16.2-2]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-1...v0.16.2-2
[0.16.2-1]: https://github.com/rockcarver/frodo-lib/compare/v0.16.2-0...v0.16.2-1
[0.16.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.16.1...v0.16.2-0
[0.16.1]: https://github.com/rockcarver/frodo-lib/compare/v0.16.0...v0.16.1
[0.16.0]: https://github.com/rockcarver/frodo-lib/compare/v0.15.3-0...v0.16.0
[0.15.3-0]: https://github.com/rockcarver/frodo-lib/compare/v0.15.2...v0.15.3-0
[0.15.2]: https://github.com/rockcarver/frodo-lib/compare/v0.15.1...v0.15.2
[0.15.1]: https://github.com/rockcarver/frodo-lib/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/rockcarver/frodo-lib/compare/v0.14.2-0...v0.15.0
[0.14.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.14.1...v0.14.2-0
[0.14.1]: https://github.com/rockcarver/frodo-lib/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/rockcarver/frodo-lib/compare/v0.13.2-0...v0.14.0
[0.13.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.13.1...v0.13.2-0
[0.13.1]: https://github.com/rockcarver/frodo-lib/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/rockcarver/frodo-lib/compare/v0.12.7...v0.13.0
[0.12.7]: https://github.com/rockcarver/frodo-lib/compare/v0.12.6...v0.12.7
[0.12.6]: https://github.com/rockcarver/frodo-lib/compare/v0.12.5...v0.12.6
[0.12.5]: https://github.com/rockcarver/frodo-lib/compare/v0.12.5-0...v0.12.5
[0.12.5-0]: https://github.com/rockcarver/frodo-lib/compare/v0.12.4...v0.12.5-0
[0.12.4]: https://github.com/rockcarver/frodo-lib/compare/v0.12.3...v0.12.4
[0.12.3]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2...v0.12.3
[0.12.2]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-10...v0.12.2
[0.12.2-10]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-9...v0.12.2-10
[0.12.2-9]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-8...v0.12.2-9
[0.12.2-8]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-7...v0.12.2-8
[0.12.2-7]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-6...v0.12.2-7
[0.12.2-6]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-5...v0.12.2-6
[0.12.2-5]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-4...v0.12.2-5
[0.12.2-4]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-3...v0.12.2-4
[0.12.2-3]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-2...v0.12.2-3
[0.12.2-2]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-1...v0.12.2-2
[0.12.2-1]: https://github.com/rockcarver/frodo-lib/compare/v0.12.2-0...v0.12.2-1
[0.12.2-0]: https://github.com/rockcarver/frodo-lib/compare/v0.12.1...v0.12.2-0
[0.12.1]: https://github.com/rockcarver/frodo-lib/compare/v0.12.1-0...v0.12.1
[0.12.1-0]: https://github.com/rockcarver/frodo-lib/compare/v0.12.0...v0.12.1-0
[0.12.0]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-8...v0.12.0
[0.11.1-8]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-7...v0.11.1-8
[0.11.1-7]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-6...v0.11.1-7
[0.11.1-6]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-5...v0.11.1-6
[0.11.1-5]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-4...v0.11.1-5
[0.11.1-4]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-3...v0.11.1-4
[0.11.1-3]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-2...v0.11.1-3
[0.11.1-2]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-1...v0.11.1-2
[0.11.1-1]: https://github.com/rockcarver/frodo-lib/compare/v0.11.1-0...v0.11.1-1
[0.11.1-0]: https://github.com/rockcarver/frodo-lib/compare/v0.10.4...v0.11.1-0
[0.10.4]: https://github.com/rockcarver/frodo/compare/v0.10.3...v0.10.4
[0.10.3]: https://github.com/rockcarver/frodo/compare/v0.10.3-0...v0.10.3
[0.10.3-0]: https://github.com/rockcarver/frodo/compare/v0.10.2...v0.10.3-0
[0.10.2]: https://github.com/rockcarver/frodo/compare/v0.10.2-0...v0.10.2
[0.10.2-0]: https://github.com/rockcarver/frodo/compare/v0.10.1...v0.10.2-0
[0.10.1]: https://github.com/rockcarver/frodo/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/rockcarver/frodo/compare/v0.9.3-7...v0.10.0
[0.9.3-7]: https://github.com/rockcarver/frodo/compare/v0.9.3-6...v0.9.3-7
[0.9.3-6]: https://github.com/rockcarver/frodo/compare/v0.9.3-5...v0.9.3-6
[0.9.3-5]: https://github.com/rockcarver/frodo/compare/v0.9.3-4...v0.9.3-5
[0.9.3-4]: https://github.com/rockcarver/frodo/compare/v0.9.3-3...v0.9.3-4
[0.9.3-3]: https://github.com/rockcarver/frodo/compare/v0.9.3-2...v0.9.3-3
[0.9.3-2]: https://github.com/rockcarver/frodo/compare/v0.9.3-1...v0.9.3-2
[0.9.3-1]: https://github.com/rockcarver/frodo/compare/v0.9.3-0...v0.9.3-1
[0.9.3-0]: https://github.com/rockcarver/frodo/compare/v0.9.2...v0.9.3-0
[0.9.2]: https://github.com/rockcarver/frodo/compare/v0.9.2-12...v0.9.2
[0.9.2-12]: https://github.com/rockcarver/frodo/compare/v0.9.2-11...v0.9.2-12
[0.9.2-11]: https://github.com/rockcarver/frodo/compare/v0.9.2-10...v0.9.2-11
[0.9.2-10]: https://github.com/rockcarver/frodo/compare/v0.9.2-9...v0.9.2-10
[0.9.2-9]: https://github.com/rockcarver/frodo/compare/v0.9.2-8...v0.9.2-9
[0.9.2-8]: https://github.com/rockcarver/frodo/compare/v0.9.2-7...v0.9.2-8
[0.9.2-7]: https://github.com/rockcarver/frodo/compare/v0.9.2-6...v0.9.2-7
[0.9.2-6]: https://github.com/rockcarver/frodo/compare/v0.9.2-5...v0.9.2-6
[0.9.2-5]: https://github.com/rockcarver/frodo/compare/v0.9.2-4...v0.9.2-5
[0.9.2-4]: https://github.com/rockcarver/frodo/compare/v0.9.2-3...v0.9.2-4
[0.9.2-3]: https://github.com/rockcarver/frodo/compare/v0.9.2-2...v0.9.2-3
[0.9.2-2]: https://github.com/rockcarver/frodo/compare/v0.9.2-1...v0.9.2-2
[0.9.2-1]: https://github.com/rockcarver/frodo/compare/v0.9.2-0...v0.9.2-1
[0.9.2-0]: https://github.com/rockcarver/frodo/compare/v0.9.1...v0.9.2-0
[0.9.1]: https://github.com/rockcarver/frodo/compare/v0.9.1-1...v0.9.1
[0.9.1-1]: https://github.com/rockcarver/frodo/compare/v0.9.1-0...v0.9.1-1
[0.9.1-0]: https://github.com/rockcarver/frodo/compare/v0.9.0...v0.9.1-0
[0.9.0]: https://github.com/rockcarver/frodo/compare/v0.8.2...v0.9.0
[0.8.2]: https://github.com/rockcarver/frodo/compare/v0.8.2-1...v0.8.2
[0.8.2-1]: https://github.com/rockcarver/frodo/compare/v0.8.2-0...v0.8.2-1
[0.8.2-0]: https://github.com/rockcarver/frodo/compare/v0.8.1...v0.8.2-0
[0.8.1]: https://github.com/rockcarver/frodo/compare/v0.8.1-0...v0.8.1
[0.8.1-0]: https://github.com/rockcarver/frodo/compare/v0.8.0...v0.8.1-0
[0.8.0]: https://github.com/rockcarver/frodo/compare/v0.7.1-1...v0.8.0
[0.7.1-1]: https://github.com/rockcarver/frodo/compare/v0.7.1-0...v0.7.1-1
[0.7.1-0]: https://github.com/rockcarver/frodo/compare/v0.7.0...v0.7.1-0
[0.7.0]: https://github.com/rockcarver/frodo/compare/v0.6.4-4...v0.7.0
[0.6.4-4]: https://github.com/rockcarver/frodo/compare/v0.6.4-3...v0.6.4-4
[0.6.4-3]: https://github.com/rockcarver/frodo/compare/v0.6.4-2...v0.6.4-3
[0.6.4-2]: https://github.com/rockcarver/frodo/compare/v0.6.4-1...v0.6.4-2
[0.6.4-1]: https://github.com/rockcarver/frodo/compare/v0.6.4-0...v0.6.4-1
[0.6.4-0]: https://github.com/rockcarver/frodo/compare/v0.6.3...v0.6.4-0
[0.6.3]: https://github.com/rockcarver/frodo/compare/v0.6.3-alpha.51...v0.6.3
[0.6.3-alpha.51]: https://github.com/rockcarver/frodo/compare/6137b8b19f1c22af40af5afbf7a2e6c5a95b61cb...v0.6.3-alpha.51
