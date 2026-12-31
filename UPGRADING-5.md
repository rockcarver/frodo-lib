# Upgrading from Frodo Library 4.x to 5.0.0

For programmers who use `@rockcarver/frodo-lib`. It has one entry per breaking change: what changed and what to do. The entries most likely to affect you come first, then four short topics, then everything else. In examples, `zion` and `matrix` stand for your own names, and all values are made up. The full text, with every detail, is in [MIGRATION.md](https://github.com/rockcarver/frodo-lib/blob/main/MIGRATION.md) (GitHub shows it as raw text because of its size). Command line users: see the [upgrade guide of frodo-cli](https://github.com/rockcarver/frodo-cli/blob/main/docs/UPGRADING-5.md).

## Before you upgrade

1. Use Node.js 22.12 or later: `npm install @rockcarver/frodo-lib@^5.0.0`.
2. Replace removed root imports with [facade members](#esm-package-root-and-the-facade), and drop `@rockcarver/frodo-lib/types/*` imports: the subpath is deprecated since 4.12.0 and the root exports the types.
3. Call `decryptSecrets` before you read a secret from an export, and keep the key with the export files.
4. If you used the file-set functions of a 5.0.0 prerelease: pull again, then give values for the new variables and create the ESVs that the files name. (4.x has no file-set functions.)
5. Export again anything that a 5.0.0 prerelease encrypted, and do not import a 5.0.0 export with a 4.x version.

## Most likely to affect you

### Node.js 22.12 or later is required

- **What changed**: 4.x needed Node.js 20 or later. `engines` of 5.0.0 says `>=22.12`. Node.js 20.0 to 20.18 and 22.0 to 22.11 throw `ERR_REQUIRE_ESM` on `require('@rockcarver/frodo-lib')`; Node.js 20.19 loads the package but is not supported.
- **What to do**: Upgrade to Node.js 22.12 or later. On an older version that you cannot upgrade, `await import('@rockcarver/frodo-lib')` still loads the package, but it is outside `engines`. Node.js started with `--no-experimental-require-module` refuses `require()` of the package too.

```console
$ node --version
v20.19.5    # enough for 4.x, not supported by 5.0.0
```

### The package root exports only `frodo`, `state` and `FrodoError`

- **What changed**: The functions and constants that the root exported are gone from it. Types are still root exports.
- **What to do**: Use the facade.

4.x:

```ts
import {
  createMcpService,
  parseSubPropertyPath,
  themeForMode,
} from '@rockcarver/frodo-lib';
```

5.0.0:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const createService = frodo.mcp.createService; // was createMcpService
const { themeForMode } = frodo.utils.terminal;
const { parseSubPropertyPath } = frodo.idm.managed.schema;
```

### Exports encrypt secrets

- **What changed**: Every `export*` function returns secrets as `$frodoSecret` entries, also in what it hands to a result callback. The key is `FRODO_EXPORT_KEY` when set, else the master key (created if there is none). `import*` functions open the entries. Without a matching key they write the rest, keep the tenant's values and warn. An object whose host, URL or port the file changes is left as it is; the warning is the only sign.
- **What to do**: Call `frodo.utils.secrets.decryptSecrets` before you read a secret from an export. Use the same `FRODO_EXPORT_KEY` on every machine that handles the file. Do not import such a file with an older version of Frodo.

```ts
import { frodo } from '@rockcarver/frodo-lib';

const data = await frodo.idm.config.exportConfigEntities();
// data.idm['external.email'] holds a $frodoSecret entry where 4.x held the password
const clear = frodo.utils.secrets.decryptSecrets(data);
```

In the file, a secret looks like this:

```json
"password": {
  "$frodoSecret": {
    "version": 2,
    "algorithm": "scrypt-aes-256-gcm",
    "keyId": "969f4685",
    "value": "..."
  }
}
```

### `saveTextToFile` and `saveJsonToFile` throw instead of returning `false`

- **What changed**: `frodo.utils.saveTextToFile` and `saveJsonToFile` returned `true`, or printed an error and returned `false`. They now return `void` and throw a `FrodoError` that names the file. `frodo.utils.saveToFile` passes the same error on.
- **What to do**: Replace result checks with `try`/`catch`; print or collect the error yourself.

4.x:

```ts
import { frodo } from '@rockcarver/frodo-lib';

if (!frodo.utils.saveTextToFile('x', 'out/file.txt')) process.exitCode = 1;
```

5.0.0:

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

try {
  frodo.utils.saveTextToFile('x', 'out/file.txt');
} catch (error) {
  console.error((error as FrodoError).message);
  process.exitCode = 1;
}
```

### `readFeatures` returns rows and outcomes, not an array

- **What changed**: `frodo.cloud.feature.readFeatures` now lists the features of the environment and of IDM and returns `{ rows, outcomes }`. A row is `{ id, source, status, installedVersion, availableVersions }`, with `source` `idm` or `cloud`; an `idm` row has no `status`, and the id is `id` (it was `_id`). `outcomes` says per source whether it was read (`ok`, `not-applicable` or `failed`). The list is not kept between calls (each call makes two requests), and a call that can read neither source throws a `FrodoError` instead of returning an empty list.
- **What to do**: Read `rows`, and check `outcomes` where a missing source matters.

4.x:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const ids = (await frodo.cloud.feature.readFeatures()).map((f) => f._id);
```

5.0.0:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const { rows, outcomes } = await frodo.cloud.feature.readFeatures();
const cloudIds = rows.filter((r) => r.source === 'cloud').map((r) => r.id);
const unread = outcomes.filter((o) => o.outcome !== 'ok');
```

### `getVariable`, `getVariables`, `putVariable` and `setVariableDescription` are removed

- **What changed**: These members of `frodo.cloud.variable` are gone. `putVariable` took a base64 value and replaced or created the variable; `createVariable` and `updateVariable` take the plain value and encode it.
- **What to do**: Use `readVariable`, `readVariables`, `createVariable` (fails if the variable exists), `updateVariable` (creates it if missing, resolves to `null` if nothing differs) and `updateVariableDescription`.

4.x:

```ts
import { frodo } from '@rockcarver/frodo-lib';

await frodo.cloud.variable.putVariable(
  'esv-zion-url',
  Buffer.from('https://zion.example.com').toString('base64'),
  'Zion URL'
);
await frodo.cloud.variable.setVariableDescription(
  'esv-zion-url',
  'URL of Zion'
);
```

5.0.0:

```ts
import { frodo } from '@rockcarver/frodo-lib';

await frodo.cloud.variable.updateVariable(
  'esv-zion-url',
  'https://zion.example.com',
  'Zion URL'
);
await frodo.cloud.variable.updateVariableDescription(
  'esv-zion-url',
  'URL of Zion'
);
```

To pass a value that is already base64, set the last argument, `noEncode`, to `true`.

### A read of something the realm does not offer now fails

- **What changed**: When PingOne Advanced Identity Cloud answers "This operation is not available" (SAML2 providers, agents, OAuth2 clients, services and similar in the root realm), reads returned an empty list or `null`. They now throw a `FrodoError` with the code `OPERATION_NOT_AVAILABLE`; so do delete-everything functions and lookups that need such an object. Affected reads include `readSaml2ProviderStubs`, `getListOfServices`, `readAgents`, `readOAuth2Clients`, `readOAuth2TrustedJwtIssuers`, `readOAuth2Provider`, `readSecretStores` and `readSocialIdentityProviders`. Exports still skip these. (For a service account in the root realm `readSocialIdentityProviders` still returns an empty list.)
- **What to do**: Catch the code where "none" is fine.

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

try {
  await frodo.saml2.entityProvider.readSaml2ProviderStubs();
} catch (error) {
  if ((error as FrodoError).code !== 'OPERATION_NOT_AVAILABLE') throw error;
}
```

### Journey imports validate first

- **What changed**: `frodo.authn.journey.importJourney`, `importJourneys` and `frodo.config.importFullConfiguration` now check journeys before writing. A structural error (missing node definition, node ID mismatch, missing connection target, missing entry node, missing inner node of a page node) rejects the import. `importJourneys` without a callback rejects the whole batch.
- **What to do**: Fix the journey, or check first with `frodo.authn.journey.validateJourneys(undefined, importData)`. To import anyway, pass `validate: false` to the journey functions, or `validateJourneys: false` to `importFullConfiguration`.

```ts
import { frodo } from '@rockcarver/frodo-lib';
import type { MultiTreeExportInterface } from '@rockcarver/frodo-lib';

declare const importData: MultiTreeExportInterface;

await frodo.authn.journey.importJourneys(importData, {
  reUuid: false,
  deps: false,
  validate: false,
});
```

### Errors serialize to a summary

- **What changed**: `JSON.stringify` and `util.inspect` of a `FrodoError`, or of the request error inside it, give a summary: message, status, method, URL, request body and response, with secrets replaced. `config`, `request` and `stack` are no longer in the JSON, and `config`, `request` and `response` are not copied by `Object.keys`, a spread or `Object.assign`.
- **What to do**: Read the properties by name (`error.originalErrors[0].config`, `.response`) instead of parsing or copying the serialized error. `getCombinedMessage()` is unchanged.

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

try {
  await frodo.idm.config.readConfigEntity('external.email');
} catch (error) {
  if (!(error instanceof FrodoError)) throw error;
  const request = error.originalErrors[0] as { config?: { url?: string } };
  console.log(request.config?.url); // 4.x: also in JSON.stringify(request)
}
```

### An import of a 4.x export fails the system roles it holds

- **What changed**: Every export made before 5.0.0 holds the seven system roles. `importInternalRoles` reports each as failed and imports the others. In `frodo.config.importFullConfiguration` without a result callback, that error ends the import: no realm and no later global section is imported.
- **What to do**: Pass a result callback, or remove the seven entries from `internalRole` before importing.

## ESM, package root and the facade

The package is one ES module build. `import` and `require` both load it (Node.js 22.12 or later). At runtime the root exports `frodo`, `state` and `FrodoError`; data-model types are root exports too. Everything else is a member of `frodo`, or of an instance from `frodo.createInstance(...)`.

```ts
import { frodo, FrodoError, state } from '@rockcarver/frodo-lib';
import type { ScriptSkeleton } from '@rockcarver/frodo-lib';
```

More: [One ES module build](#one-es-module-build-distindexjs-is-gone), [Jest in CommonJS mode](#jest-in-commonjs-mode-cannot-load-the-library), [MCP values](#mcp-values-are-no-longer-root-exports), [terminal values](#terminal-and-theme-values-are-no-longer-root-exports), [schema values](#managed-object-schema-values-are-no-longer-root-exports).

## Secrets and placeholders

- An **export** holds `$frodoSecret` entries. `import*` functions open them; your own code calls `frodo.utils.secrets.decryptSecrets`.
- A **pulled file set** holds variables such as `${APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET}`. Take each name from the file or from the pull's finding, and give the value to the push:

```ts
import { state } from '@rockcarver/frodo-lib';

state.setEnv('APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET', 'not-a-real-secret');
state.setEnvs({ ESV_ZION_URL: 'https://zion.example.com' });
// or fill from process.env, except credential variables of Frodo, CI, cloud and package registries
state.setUseProcessEnvironmentForPlaceholders(true);
```

- `&{esv.name}` is different: the tenant fills it from an ESV, and the library sends the text as it is.

How pulls name the variables: [Variables and secrets in pulled files](https://github.com/rockcarver/frodo-cli/blob/main/docs/UPGRADING-5.md#variables-and-secrets-in-pulled-files).

## Errors

Library calls throw `FrodoError`. Read `httpStatus`, `code` and `getCombinedMessage()` instead of the request error of the HTTP client. A bulk call that tries every item throws one `FrodoError` with one entry in `originalErrors` per failed item. With a result callback you get each failure in the callback, and the call resolving does not mean that every item worked.

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';
import type { ConfigEntityExportInterface } from '@rockcarver/frodo-lib';

declare const importData: ConfigEntityExportInterface;

try {
  await frodo.idm.config.importConfigEntities(importData);
} catch (error) {
  if (!(error instanceof FrodoError)) throw error;
  console.error(error.getCombinedMessage(), error.originalErrors.length);
}
```

## Deletes and results

- Delete functions refuse an id that is not one plain name, and act on an exact match only. See [Requests, ids and names](#requests-ids-and-names).
- A delete of a whole type leaves built-in IDM entities. See [Deletes](#deletes).
- Results changed where one call covers several sources or items: [`readFeatures`](#readfeatures-returns-rows-and-outcomes-not-an-array), [journey imports with a callback](#importjourneys-with-a-callback-reports-each-journey), [missing scopes](#a-missing-oauth-scope-is-a-failed-item).

## Platform, package and types

### One ES module build, `dist/index.js` is gone

- **What changed**: The package ships one build, `dist/index.mjs`, that `require()` and `import` both load. A program that mixes the two now gets one `state` object and one `FrodoError` class.
- **What to do**: Keep `import` or `require` of `@rockcarver/frodo-lib`. Remove paths to `dist/index.js` from bundler settings, aliases and scripts.

```js
const { frodo, state, FrodoError } = require('@rockcarver/frodo-lib'); // still works
```

### Jest in CommonJS mode cannot load the library

- **What changed**: A test that runs Jest in CommonJS mode and loads the real package fails with `Must use import to load ES Module`.
- **What to do**: Mock the package with a factory (`jest.mock('@rockcarver/frodo-lib', () => ({ ... }))`), or write the tests as ES modules and run Jest 30 with `NODE_OPTIONS=--experimental-vm-modules` (Node.js 24.9 or later).

### Clearing `require.cache` no longer resets the library

- **What changed**: Deleting the entry from `require.cache` and requiring again returns the same module, with its `state` kept.
- **What to do**: For a fresh state create an instance, `frodo.createInstance({ ... })` (it has a `state` of its own), or use a separate process.

### The namespace of `import` has an extra key, `module.exports`

- **What changed**: `Object.keys(await import('@rockcarver/frodo-lib'))` also lists `module.exports`, the object that `require()` returns. Assigning to a member of the object that `require()` returns changes that object only.
- **What to do**: Skip that key if you enumerate the exports. To stub something, patch a member of the facade, for example `frodo.login.getTokens = stub`, which is the same object for everyone.

### Proxy auto-config (PAC) scripts are not supported

- **What changed**: A proxy variable (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`) that starts with `pac+` no longer runs a script to choose the proxy. A request it applies to is refused before anything is sent.
- **What to do**: Set the variable to the proxy server itself (for example `http://proxy.example.com:3128`) and list the hosts that need no proxy in `NO_PROXY`.

### The proxy settings of npm are no longer read

- **What changed**: `npm_config_proxy`, `npm_config_http_proxy`, `npm_config_https_proxy` and `npm_config_no_proxy` (set by `npm run` and `npx`) are ignored, so a proxy that only npm's configuration names is not used.
- **What to do**: Set `HTTPS_PROXY`, and `HTTP_PROXY` and `NO_PROXY` as needed.

### A token is signed with the algorithm of its key

- **What changed**: The service account login, the Amster login and `frodo.utils.jose.createSignedJwtToken` always signed with RS256. They now use RS256 for an RSA key, ES256, ES384 or ES512 for an EC key, EdDSA for an Ed25519 key, and the algorithm that an ML-DSA key names. PingOne Advanced Identity Cloud accepts RSA and EC P-256 keys for service accounts, not ML-DSA (checked December 2026: the login fails with `SIGNING_ALGORITHM_NOT_ACCEPTED`).
- **What to do**: Nothing for RSA keys.

### The type of a private key is `JwkPrivate`

- **What changed**: Where the types named an RSA key, for example `state.getServiceAccountJwk()`, they now name `JwkPrivate` (`JwkRsa`, `JwkEc`, `JwkOkp` or `JwkAkp`). `frodo.utils.jose.getJwkRsaPublic` returns a `JwkPublic`.
- **What to do**: TypeScript that reads a member of an RSA key narrows the value first.

```ts
import { state } from '@rockcarver/frodo-lib';
import type { JwkRsa } from '@rockcarver/frodo-lib';

const jwk = state.getServiceAccountJwk() as JwkRsa; // 4.x: already typed as RSA
console.log(jwk?.n); // undefined when no key is set
```

### Record and replay (`FRODO_MOCK`) is not in the published package

- **What changed**: The package no longer contains Polly. With `FRODO_MOCK` set and the packages missing, every request fails with `FRODO_MOCK is set, but record and replay is not available` and nothing is sent.
- **What to do**: Unset `FRODO_MOCK`, or install the packages beside your program. A single-file build records and replays only if it was built where they were installed.

```console
$ npm install --save-dev @pollyjs/core@6 @pollyjs/adapter-node-http@6 @pollyjs/persister-fs@6
```

## Removed API

The package root now exports `frodo`, `state` and `FrodoError` at runtime, and all types. Everything else is reached through the facade, `frodo`.

### MCP values are no longer root exports

- **What changed**: The MCP helpers that the package root exported are gone from the root. Some are members of `frodo.mcp`; the other helpers (ranking, semantic matching, profile and docs helpers, `createToolRuntime` and so on) are removed without replacement.
- **What to do**: Use `frodo.mcp`:

| 4.x root export              | 5.0.0                                 |
| ---------------------------- | ------------------------------------- |
| `createMcpService`           | `frodo.mcp.createService`             |
| `hydrateMcpDiscoveryContext` | `frodo.mcp.hydrateDiscoveryContext`   |
| `buildCapabilityInventory`   | `frodo.mcp.buildCapabilityInventory`  |
| `listMcpProfiles`            | `frodo.mcp.listProfiles`              |
| `resolveMcpProfileSelection` | `frodo.mcp.resolveProfileSelection`   |
| `MCP_POLICY_PRESETS`         | `frodo.mcp.policyPresets`             |
| `resolveRequestScopedFrodo`  | `frodo.mcp.resolveRequestScopedFrodo` |
| `getRealmFromContext`        | `frodo.mcp.getRealmFromContext`       |

For a specific instance, call the member on that instance instead of passing `frodoInstance` or `frodoRoot`, for example `frodo.createInstance({ ... }).mcp.createService(options)`.

### Terminal and theme values are no longer root exports

- **What changed**: `theme`, `themeForMode`, `resolveThemeMode`, `FRODO_COLOR_THEME_ENV_KEY`, `contrastRatio`, `TerminalContrastFilter`, `ALL_ANSI_COLOR_NAMES`, `detectTerminalBackgroundRgb` and `matchBackgroundPreset` are not exported by the package root.
- **What to do**: Read them from `frodo.utils.terminal`.

4.x:

```ts
import { themeForMode } from '@rockcarver/frodo-lib';
```

5.0.0:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const { themeForMode } = frodo.utils.terminal;
```

### Managed object schema values are no longer root exports

- **What changed**: The schema helpers, such as `buildManagedObjectSchemaPropertyPayload`, `setSchemaProperty`, `parseSubPropertyPath`, `buildManagedObjectTypeSchema`, `MANAGED_OBJECT_TYPE_DEFAULT_ICON` and the relationship helpers, are not exported by the package root.
- **What to do**: Use the members of the same names on `frodo.idm.managed.schema`.

4.x:

```ts
import { parseSubPropertyPath } from '@rockcarver/frodo-lib';
```

5.0.0:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const { parseSubPropertyPath } = frodo.idm.managed.schema;
```

### The journey classification functions are removed

- **What changed**: `isCustomJourney`, `isPremiumJourney`, `isCloudOnlyJourney` and `getJourneyClassification` of `frodo.authn.journey` are gone, with the types `JourneyClassificationType` and `JourneyClassification`.
- **What to do**: There is no replacement; remove the calls.

### The node classification functions are removed

- **What changed**: `isPremiumNode`, `isCloudOnlyNode`, `isCloudExcludedNode`, `isDeprecatedNode`, `isCustomNode` and `getNodeClassification` of `frodo.authn.node` are gone, with the types `NodeClassificationType` and `NodeClassification`.
- **What to do**: There is no replacement; remove the calls.

### `isServiceAccountsFeatureAvailable` is removed

- **What changed**: `frodo.cloud.serviceAccount.isServiceAccountsFeatureAvailable` is gone.
- **What to do**: Call `frodo.cloud.serviceAccount.createServiceAccount` and handle its error.

### `frodo.cloud.feature.hasFeature` is removed

- **What changed**: The function is gone. It answered `false` also when the list could not be read.
- **What to do**: Read the list and look for the id.

4.x:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const has = await frodo.cloud.feature.hasFeature('remote-mcp');
```

5.0.0:

```ts
import { frodo } from '@rockcarver/frodo-lib';

const features = await frodo.cloud.env.readEnvFeatures(); // throws if it cannot be read
const has = features.some((feature) => feature.id === 'remote-mcp');
```

### `state.getFeatures`, `state.setFeatures` and the `features` option are removed

- **What changed**: The state no longer keeps a feature list, and `createInstance` takes no `features`.
- **What to do**: Remove them. Read features from the tenant when you need them.

### `initConnectionProfiles` no longer migrates `.frodorc`

- **What changed**: The migration of `~/.frodo/.frodorc` (Frodo before 0.16.2-11) into `Connections.json` is removed. It could not act for the default profiles file since 2.0.0-30, so nothing changes for a default setup that already has `Connections.json`. A `.frodorc` file is left alone.
- **What to do**: If your connections exist only in `.frodorc`, save them again with `frodo.conn.saveConnectionProfile`.

### `listOrganizationsTopDown` is removed

- **What changed**: The module function `listOrganizationsTopDown` is removed. It was never on the facade.
- **What to do**: Nothing, unless you imported it from the source module.

## Secrets, credentials and sign-in

### Upper-environment credentials are not saved next to a local master key

- **What changed**: On PingOne Advanced Identity Cloud, a connection profile no longer takes a password, service account key, log API key or Amster key for a UAT, staging or production environment (or one whose environment cannot be determined) while the master key is a file on this computer. The error code is `CREDENTIAL_STORAGE_REFUSED`. ForgeOps and self-managed deployments are not affected.
- **What to do**: Keep the key elsewhere (`FRODO_MASTER_KEY`, or a key file on a Linux in-memory file system such as a mounted secret), do not save the credential, or accept it with `state.setAllowLocalMasterKey(true)`. The profile remembers the acceptance. `frodo.conn.readStoredCredentialExposure(host)` tells you about credentials saved earlier.

```ts
import { frodo, state } from '@rockcarver/frodo-lib';

state.setAllowLocalMasterKey(true); // only when your user accepted the risk
await frodo.conn.saveConnectionProfile(state.getHost());
```

Never replace a key that is in use: what it encrypted cannot be opened again. A master key is one line of base64 text for 32 random bytes, in `FRODO_MASTER_KEY` or in a file named by `FRODO_MASTER_KEY_PATH`. The file is read as it is, so write it without a newline:

```sh
(umask 077; set -C; openssl rand -base64 32 | tr -d '\n' > masterkey.key)
```

### Encrypted entries open only where the export wrote them

- **What changed**: An entry is tied to its object and its path (not to the realm or host). Moving or copying it, or changing an id, name or type on the way to it, makes `import*` and `decryptSecrets` refuse the whole data. Exports encrypted by a 5.0.0 prerelease (`"version": 1`) no longer open.
- **What to do**: To edit an export, put the secret itself in place of the entry. Export again anything a prerelease encrypted. Review changes to hosts and URLs in exports that others can edit, because those fields are not tied to the secret.

```json
"password": "the-new-secret"
```

### Host user information is not stored

- **What changed**: A host typed as `https://user:password@host/am` is stored and reported without the user name and password, for example by `frodo.cache.list()`.
- **What to do**: If you compare a stored host with your own, remove the user information from both.

```ts
declare const myHost: string;

const bare = new URL(myHost);
bare.username = bare.password = '';
```

### Frodo's own credential variables are not used for placeholders

- **What changed**: With `state.setUseProcessEnvironmentForPlaceholders(true)` (off by default), `${FRODO_PASSWORD}`, `${FRODO_SA_JWK}`, `${FRODO_MASTER_KEY}` and Frodo's other credential variables have no value, and the push fails.
- **What to do**: Use another variable name, or set the value yourself with `state.setEnv(name, value)`.

### CI, cloud and package registry variables are not used for placeholders

- **What changed**: With `state.setUseProcessEnvironmentForPlaceholders(true)`, names such as `GITHUB_TOKEN`, `CI_JOB_TOKEN`, `AWS_SECRET_ACCESS_KEY`, `AZURE_CLIENT_SECRET` or `NPM_TOKEN` have no value. `state.getNamesTakenFromProcessEnvironment()` lists the names that were taken from the environment.
- **What to do**: Rename the placeholder, or pass the value with `state.setEnv` or `state.setEnvs`.

```ts
import { state } from '@rockcarver/frodo-lib';

declare const myToken: string;

state.setEnv('GITHUB_TOKEN', myToken); // a value you give by name is used
```

### A redirect to another server takes no credential along

- **What changed**: A redirect to another host or port (also from `https` to `http`) is followed without any credential for reads, and writes and sign-ins are refused (a redirected `POST` answered with 301, 302 or 303 is followed as a `GET` without body or credentials).
- **What to do**: Set the host that the requests end up at.

### Files that hold a secret are readable by their owner only

- **What changed**: `saveToFile`, `saveJsonToFile`, `saveTextToFile` and `appendTextToFile` set mode 0600 when the text holds private key material, a `$crypto` value or a secret value, also on an existing file. Encrypted `$frodoSecret` entries alone do not count.
- **What to do**: If another user reads the file, change its mode yourself.

### A chosen sign-in is not exchanged for another credential

- **What changed**: After a forced user login, a `credentialOverride`, a browser sign-in or a profile preference, a call that needs more rights fails. It no longer switches to the service account or another credential.
- **What to do**: Choose a credential that has the rights, or choose none.

### A saved sign-in preference beats a service account from the environment

- **What changed**: A profile that prefers the user, Amster key or browser is now used even when `FRODO_SA_ID` or `FRODO_SA_JWK` are set. A service account you set on the state, a `credentialOverride` and a forced user login still come first.
- **What to do**: Where a job needs the service account, pass `'svcacct'` as the last argument (`credentialOverride`) of `frodo.login.getTokens`, or remove the preference from the profile.

```ts
import { frodo } from '@rockcarver/frodo-lib';

await frodo.login.getTokens(
  false,
  true,
  undefined,
  undefined,
  false,
  undefined,
  'svcacct'
);
```

### Profiles no longer save header overrides from environment variables

- **What changed**: `FRODO_AUTHENTICATION_HEADER_OVERRIDES` and `FRODO_CONFIGURATION_HEADER_OVERRIDES` apply to the running process only. A profile that already holds such a header keeps it.
- **What to do**: Set headers on the state to have them saved. Remove saved ones with `removeHeaderOverrides`.

```ts
import { frodo } from '@rockcarver/frodo-lib';

declare const host: string;

await frodo.conn.saveConnectionProfile(host, {
  removeHeaderOverrides: ['configuration', 'authentication'],
});
```

### Header overrides of a profile apply to its host only

- **What changed**: Headers from a loaded profile replace those of the previous one and are neither sent nor saved for another host. Headers you set with `setAuthenticationHeaderOverrides` or `setConfigurationHeaderOverrides` still apply to every host.
- **What to do**: If you change the host after loading a profile and need the same headers, set them yourself.

### Other profile settings apply to their host only

- **What changed**: The IDM URL, OAuth2 client and redirect URI, login journey and sign-in preference of a profile no longer carry over to the next profile or host. The user name, password and other credentials of the profile stay in the state when you only change the host. Load the profile of the new host, or use `frodo.createInstance({ host })`, so that they are not sent to it. If no profile matches, loading throws and the old credentials stay.
- **What to do**: If you change the host after loading a profile and need the same settings, set them yourself.

### A service account without a key has no key

- **What changed**: `setServiceAccountJwk(undefined)` or `null` no longer stores `{}`. `getServiceAccountJwk()` returns `undefined` and `FRODO_SA_JWK` applies.
- **What to do**: Test for absence, not for an empty object.

### A sign-in no longer saves values that only environment variables gave

- **What changed**: The save after a sign-in no longer writes values from `FRODO_USERNAME`, `FRODO_PASSWORD`, `FRODO_SA_ID`, `FRODO_SA_JWK`, `FRODO_LOG_KEY`, `FRODO_LOG_SECRET`, `FRODO_IDM_HOST` and the other connection variables. A save you call yourself still writes them.
- **What to do**: Call `saveConnectionProfile` yourself to keep them. If your code saves without the user asking, pass `automatic: true`.

```ts
import { frodo } from '@rockcarver/frodo-lib';

declare const host: string;

await frodo.conn.saveConnectionProfile(host); // you asked: environment values are stored
await frodo.conn.saveConnectionProfile(host, { automatic: true }); // only what the state holds
```

### A profile keeps only a found Identity Governance status

- **What changed**: An unknown status is no longer saved or loaded as `isIGA: false`, so a later login asks again.
- **What to do**: Nothing.

### A stored false for Identity Governance is ignored

- **What changed**: Only a stored `true` is read from a profile. A status that cannot be read stays unknown, and deletes of everything then leave what Identity Governance provides.
- **What to do**: Do not rely on a stored `false`. Set `FRODO_IGA=false` if the environment has no Identity Governance and you want those parts left out.

### The Identity Governance status belongs to its host

- **What changed**: After `setHost` or loading a profile for another host, the status is unknown until a login or a stored `true` determines it.
- **What to do**: Nothing.

### A detected deployment type belongs to its host

- **What changed**: A type found by a login or read from a profile no longer applies after the state moves to another host. A type you set with `setDeploymentType(type)` still applies everywhere.
- **What to do**: Nothing.

### updateAccessToken is treated as a secret

- **What changed**: An OAuth2 client's `updateAccessToken` (its registration access token) is replaced by a variable in pulled files and hidden in error answers and MCP results.
- **What to do**: Provide the value for the new variable at push.

### Reading environment features needs only the read scope

- **What changed**: A service account that only has `fr:idc:feature:read` can read environment features (`frodo.cloud.env.readEnvFeatures`). It costs one more token request.
- **What to do**: Nothing. Installing and uninstalling still need `fr:idc:feature:*`.

### New service accounts get the gateway scope

- **What changed**: `fr:idc:gateway:*` is a default scope of new service accounts, and a login with the default scope list asks for it.
- **What to do**: Nothing.

### A refused features API call does not fall back to the user password

- **What changed**: When a session lacks a features scope, the library no longer signs in with the user name and password of the connection. A service account is still tried.
- **What to do**: Grant the scope to the service account.

## Output, errors and masking

### Log exporter headers are hidden in curl output and errors

- **What changed**: In a request body that has an `endpoint` next to `headers` (a log exporter), curl output and serialized errors show every header value as `<redacted>`. A value that only refers to another one (`&{esv.name}`) stays. The request that is sent does not change.
- **What to do**: Nothing. To see the values in curl output, call `state.setCurlirizeSecrets(true)`.

### Debug output masks credentials

- **What changed**: Messages that reach your debug handler (`state.setDebugHandler`) have secrets replaced by `<redacted>`, and the login no longer writes the session token. An `Error` arrives as a plain object with `name` and `message` (no stack, not an `Error` instance). There is no switch to show the values.
- **What to do**: Nothing, unless your debug handler reads a value or checks `message instanceof Error`.

### Debug output, curl output and errors redact more values

- **What changed**: One rule set now decides what is a secret, so values that were visible before (a device code, a numbered password field, a signature in a URL) can read `<redacted>`.
- **What to do**: Nothing. `state.setCurlirizeSecrets(true)` shows curl output unmasked.

### Security report text masks more

- **What changed**: `frodo.security` is new in 5.0.0, so this matters only to users of a prerelease: report text writes `***` for PEM private keys and secret `name=value` pairs, and a mitigation is not applied when a value it would have to keep for the journal holds one.
- **What to do**: Nothing.

### Curl output hides the authId and reads error bodies

- **What changed**: The curl command of a login step shows `"authId":"<redacted>"`. Printed errors also replace secrets found inside texts (JSON in a string, form fields), and write `<text of N characters not written>` for a text they cannot read safely.
- **What to do**: Nothing, unless you copy an `authId` from curl output: then call `state.setCurlirizeSecrets(true)`.

### Curl output and errors hide every name that pulls treat as secret

- **What changed**: A member name that a file-set pull replaces with a variable is also hidden in curl output and error views (`key` only as the key of a `remoteConnectorServers` entry).
- **What to do**: Nothing.

### Curl output and errors hide private key sets

- **What changed**: A `jwkSet` or `jwks` member that holds private or symmetric key material, or that cannot be read as a key set, reads `<redacted>`. Public key sets stay visible, and the request that is sent does not change.
- **What to do**: Nothing. `state.setCurlirizeSecrets(true)` shows it in curl output.

### Server answers to failed requests are redacted

- **What changed**: What the library says about a failed answer (`getCombinedMessage()`, `httpDetail` and the other `http...` fields, `toJSON`, `frodo.utils.getPrintableResponseData`) shows `<redacted>` at members that hold a secret. `error.response.data` is unchanged.
- **What to do**: If code needs the real value, read `error.response.data` of the request error, not the text fields.

### Invalid JSON errors no longer quote the file text

- **What changed**: When a text is not valid JSON after its placeholders are filled, the cause of `frodo.utils.readJsonFile` (and of the IDM config and journey imports) is now a `FrodoError` that says `The text is not valid JSON` (with a position when Node gives one), not a `SyntaxError` that shows part of the text.
- **What to do**: Code that checks the class or message of that cause must handle the new one. Look at the file named in the outer message.

## Requests, ids and names

A "plain name" below means one path segment: not empty, not `.` or `..`, no slash, backslash, `?`, `;`, `#`, `%` or control character, and no blank at either end. Ids and names go to the library as they are, never URL encoded.

### A request whose path leaves its route is not sent

- **What changed**: Every request of the library (also through `frodo.factory`, `frodo.rawConfig` and the MCP server) is checked before it is sent. Refused are dot segments (also encoded), backslashes, encoded slashes, control characters, `#`, a URL with a blank at an end, and IDM config paths with more than two names or an empty one. The call fails with a `FrodoError` with the code `REQUEST_PATH_REFUSED`, without a login or a request. There is no switch to turn the check off.
- **What to do**: Pass plain ids and names. To recognize the refusal, look for the code in the error and its `originalErrors`. The check does not see a `?` or `;` in an id on a read: validate ids that come from users yourself.

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

try {
  await frodo.idm.config.readConfigEntity('../managed/alpha_user');
} catch (error) {
  const refused =
    error instanceof FrodoError &&
    [error, ...error.getOriginalErrors()].some(
      (e) => (e as FrodoError).code === 'REQUEST_PATH_REFUSED'
    );
  console.log(refused); // true; nothing was sent
}
```

### `delete*` functions refuse an id that leaves its path

- **What changed**: An id or name with a dot segment, a backslash, an encoded slash or a control character makes a `delete*` call, and `frodo.cloud.secret.pruneVersionsOfSecret`, fail before anything is sent. 4.x put it into the path, so it could address another object. A function that works through a list counts it as one failed item. `deleteEmailTemplate` takes the name without the `emailTemplate/` prefix.
- **What to do**: Pass the id the tenant lists, and the e-mail template name without prefix (`deleteEmailTemplate('welcome')`).

### A managed object type that is not one name is refused

- **What changed**: The functions of `frodo.idm.managed`, `frodo.idm.managed.schema`, `frodo.idm.managedSystem` and those that call them refuse a type such as `x/../svcacct`, `svcacct/` or `svcacct ` before any request.
- **What to do**: Pass the exact type, for example `alpha_user`.

### Deletes of scripts, nodes, mappings, roles and services refuse `?`, `;` and outer blanks

- **What changed**: These refuse an id that is not a plain name (for example `x?y`, `a;b` or ` a`): `deleteScript`, `deleteScripts`, `deleteScriptByName`, `deleteCustomNode`, `deleteCustomNodes`, `deleteMapping` and `deleteMappings` (new style `mapping/<name>`), all internal role functions of `frodo.role`, and `exportService`, `exportServices`, `getFullServices`, `deleteFullService`, `deleteFullServices` and the next descendent deletes of `frodo.service` (`federation/<name>` is allowed). A pull of services writes no file for such a listed id and reports it. The service write functions (`putService`, `importService` without `clean`) do not check the id.
- **What to do**: Give the id as the tenant spells it, without `?`, `;` or blanks at an end.

### A bulk delete refuses a listed id with `?` or `;`

- **What changed**: `frodo.idm.config.deleteConfigEntities` and `deleteConfigEntitiesByType`, `frodo.email.template.deleteEmailTemplates`, `frodo.authn.journey.deleteJourneys` and `frodo.authn.node.removeOrphanedNodes` sent such a listed id as it was (`a?b` addressed `a`). It is now one failed item and no request is sent for it.
- **What to do**: Remove such objects another way, and check the failures the call reports.

### A delete by id addresses that id or sends nothing

- **What changed**: A `%` in an id is now sent as `%25` and a `/` as `%2F` (refused on routes without slashes in names), so a server can no longer read `a%41` as `aA`. An id with `?` or `;` makes the delete fail with no request.
- **What to do**: Nothing for plain ids. Pass the id as it is, not encoded.

### A delete by typed id or name needs an exact match

- **What changed**: A delete that looks an object up by what you typed now deletes only an exact match (case and blanks count, nothing is a pattern), and deletes nothing when several match. This covers, among others, `deleteScriptByName`, `deleteApplicationByName`, `deleteInternalRoleByName`, `deleteSaml2Provider`, the agent deletes of `frodo.agent`, and the IGA deletes by name. `deleteConfigEntitiesByType('schedule')` no longer deletes `scheduler`.
- **What to do**: Pass the id or name exactly as it is stored.

### `deleteTelemetry('')` is an error

- **What changed**: 4.x deleted every exporter for an empty id. An empty or non-text id is now an error and nothing is sent.
- **What to do**: Leave the id out to delete all exporters: `frodo.cloud.telemetry.deleteTelemetry()`.

### A service next descendent with an empty id or type is not sent

- **What changed**: `deleteServiceNextDescendent(s)` and `deleteFullService(s)` of `frodo.service` sent such a delete to the collection. They now refuse it: it counts as one descendent that could not be deleted, and its service is kept.
- **What to do**: Give both the id and the type.

### `${toString}` and similar names are unset placeholders

- **What changed**: A placeholder named like a member of every object (`toString`, `constructor`, `valueOf` and so on) used to read that member. It now fails like any unset name, and `state.getEnv('toString')` gives `undefined`.
- **What to do**: Set a value with `state.setEnv` if you use such a name (`__proto__` cannot be set).

### More file-name collisions are reported on case-insensitive disks

- **What changed**: A pull to a file set compares file names with full Unicode case folding, so `ß` and `ss` or `ﬁ` and `fi` also count as one name. The later object is reported as a collision and gets no file; before, one file replaced the other.
- **What to do**: Rename one of the objects.

## Deletes

### deleteMappings with a filter deletes only the matching mappings

- **What changed**: `frodo.idm.mapping.deleteMappings(connectorId, moType)` now deletes only the mappings of that connector and type (both, when both are given) and returns only those. In 4.x, a filtered call deleted every new-style mapping.
- **What to do**: Call it without arguments to delete every mapping.

```ts
// Each line deletes several mappings: uncomment only the one you mean.
// await frodo.idm.mapping.deleteMappings('ldap'); // mappings of that connector
// await frodo.idm.mapping.deleteMappings('ldap', 'alpha_user'); // of both
// await frodo.idm.mapping.deleteMappings(); // ALL mappings
```

### deleteMapping of a legacy mapping keeps the sync configuration as stored

- **What changed**: `deleteMapping('sync/<name>')` removes that one entry and writes every other entry and property as stored. It no longer adds `_id` or recomputes `syncAfter` on the others.
- **What to do**: Nothing. The other legacy mapping writes do the same, see [Legacy mapping writes](#legacy-mapping-writes-keep-what-the-tenant-stores).

### deleteMappings tries every mapping before it throws

- **What changed**: A mapping that cannot be deleted no longer stops the others. The function then throws one `FrodoError` with one nested error per failed mapping.
- **What to do**: Read `error.originalErrors` or `error.getCombinedMessage()`.

### A failed trusted JWT issuer delete is a FrodoError

- **What changed**: `frodo.oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer` now rejects with a `FrodoError` that names the realm and issuer. In 4.x it rejected with the raw request error.
- **What to do**: Read `error.httpStatus` instead of `error.response`.

4.x:

```ts
import { frodo } from '@rockcarver/frodo-lib';

try {
  await frodo.oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer('zion-issuer');
} catch (error) {
  if ((error as any).response?.status !== 404) throw error;
}
```

5.0.0:

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

try {
  await frodo.oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer('zion-issuer');
} catch (error) {
  if (!(error instanceof FrodoError) || error.httpStatus !== 404) throw error;
}
```

### deleteFullServices deletes one service at a time

- **What changed**: It no longer deletes all services at once.
- **What to do**: Nothing.

### deleteConnectors(true) also deletes the connector mappings

- **What changed**: The deep delete of all connectors now removes each connector's mappings. In 4.x it found none and left them.
- **What to do**: Call `frodo.idm.connector.deleteConnectors()` (or pass `false`) to keep the mappings.

### Delete-all of managed objects reads every id first

- **What changed**: `frodo.idm.managed.deleteManagedObjects` and `frodo.idm.managedSystem.deleteManagedSystemObjects` collect all matching ids before deleting any. If the ids cannot all be read, nothing is deleted. Every object is tried and failures are reported together.
- **What to do**: Nothing.

### Deleting a whole type keeps the built-in IDM entities

- **What changed**: `frodo.idm.config.deleteConfigEntities`, `deleteConfigEntitiesByType` and `frodo.email.template.deleteEmailTemplates` leave built-in endpoints, and where Identity Governance exists or is unknown, its schedules, endpoints and e-mail templates. `frodo.idm.config.isBuiltInConfigEntity(entity)` tells which are built in.
- **What to do**: To delete them too, pass `true` as the last argument, or delete them by name.

```ts
// Each line deletes on its own, built-in entities included: uncomment only the one you mean.
// await frodo.idm.config.deleteConfigEntities(undefined, true); // EVERY IDM config entity
// await frodo.idm.config.deleteConfigEntitiesByType('schedule', undefined, true);
// await frodo.email.template.deleteEmailTemplates(true);
```

### A failed journey delete reports a FrodoError

- **What changed**: The `error` in the status of `frodo.authn.journey.deleteJourney` and `deleteJourneys` is a `FrodoError` that wraps the request error.
- **What to do**: The declared return type does not list `error`, so cast to read it.

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

const status = await frodo.authn.journey.deleteJourney('zionLogin', {
  deep: true,
  verbose: false,
});
const { error } = status as { error?: FrodoError };
if (error) console.error(error.httpStatus, error.getCombinedMessage());
```

## Agents, OAuth2 and applications

### Reading agents throws when an agent type cannot be read

- **What changed**: `frodo.agent.readAgents` (and what calls it) used to treat a failing agent type as an empty list. Now only HTTP 501 is skipped; other failures are collected and thrown in one `FrodoError` that names the types.
- **What to do**: Handle the error.

### `importAgents` reports agents of an unavailable type as failed

- **What changed**: An agent whose type answers HTTP 501 was skipped silently by `frodo.agent.importAgents`. It is now a failed agent: without a result callback one `FrodoError` is thrown after all agents were tried.
- **What to do**: Remove the agent from the file, or pass a result callback (`frodo.agent.importAgents(data, false, callback)`) and decide what to do.

```ts
import { frodo } from '@rockcarver/frodo-lib';
import type { AgentExportInterface } from '@rockcarver/frodo-lib';

export async function run(data: AgentExportInterface) {
  await frodo.agent.importAgents(data, false, (error, agent) => {
    if (error) console.error(error.message);
    else console.log(agent?._id);
  });
}
```

### `importAgentGroups` reports groups of an unavailable type as failed

- **What changed**: As for agents: a group whose type answers HTTP 501 is now a failure of `frodo.agent.importAgentGroups`, not a silent skip.
- **What to do**: Remove the group from the data, or pass a result callback and handle the error.

### Generic agent functions leave out JWT issuers and CIMD profiles

- **What changed**: `readAgentTypes`, `readAgents`, `readAgent`, `exportAgents`, `exportAgent`, `deleteAgents` and `deleteAgent` of `frodo.agent` no longer handle `TrustedJwtIssuer` or `CIMDProfile`. `readAgent(id)` of one says "not found", and `deleteAgents` no longer deletes them.
- **What to do**: Use `frodo.oauth2oidc.issuer` (`readOAuth2TrustedJwtIssuers`, `exportOAuth2TrustedJwtIssuers`, `deleteOAuth2TrustedJwtIssuers`, ...) and `frodo.oauth2oidc.cimd` (`readCIMDProfiles`, `exportCIMDProfiles`, `deleteCIMDProfiles`, ...). `importAgent`, `importAgents` and `readAgentByTypeAndId` still accept both types.

```ts
import { frodo } from '@rockcarver/frodo-lib';

export async function run() {
  // 4.x: frodo.agent.readAgents() included trusted JWT issuers
  const agents = await frodo.agent.readAgents();
  const issuers = await frodo.oauth2oidc.issuer.readOAuth2TrustedJwtIssuers();
  return [agents, issuers];
}
```

### Full exports keep JWT issuers and CIMD profiles in their own sections

- **What changed**: `frodo.config.exportFullConfiguration` writes issuers only to `realm.<realm>.trustedJwtIssuer` (4.x also wrote them to `realm.<realm>.agent`) and CIMD profiles to `realm.<realm>.cimdProfile`. `importFullConfiguration` reads old and new files.
- **What to do**: Readers of the file must look in the new sections. 4.x skips the `cimdProfile` section without a message, so do not import CIMD profiles with it.

### Generic agent functions no longer handle AI agents

- **What changed**: `frodo.agent.readAgents`, `readAgent`, `exportAgent`, `deleteAgents` and the other generic functions skip the `AIAgent` type. `readAIAgents`, `exportAIAgents` and `deleteAIAgents` also throw now, instead of returning a first page, when the list is incomplete.
- **What to do**: Use the AI agent functions of `frodo.agent`: `readAIAgents`, `readAIAgent`, `exportAIAgents`, `deleteAIAgent`, `deleteAIAgents`, `importAIAgents`.

```ts
// Each line deletes all of them: uncomment only the one you mean.
// await frodo.agent.deleteAgents(); // in 4.x this included AI agents
// await frodo.agent.deleteAIAgents(); // in 5.0.0 AI agents are deleted here
```

### Full exports store AI agents under `aiAgent`

- **What changed**: `frodo.config.exportFullConfiguration` writes AI agents to `realm.<realm>.aiAgent`, not `realm.<realm>.agent`. The import reads both.
- **What to do**: Read them from `aiAgent`. 4.x skips that section without a message.

### Generic agent functions no longer handle software publishers

- **What changed**: The generic functions of `frodo.agent` skip `SoftwarePublisher`, and `readAgentTypes` no longer lists it.
- **What to do**: Use `frodo.oauth2oidc.publisher` (`readSoftwarePublishers`, `exportSoftwarePublishers`, `importSoftwarePublishers`, `deleteSoftwarePublishers`, `isSoftwarePublisherAvailable`). `importAgent` and `importAgents` still accept old agent files.

### Full exports store software publishers in their own section

- **What changed**: `frodo.config.exportFullConfiguration` writes publishers to `realm.<realm>.softwarePublisher`, not `realm.<realm>.agent`. The import reads both.
- **What to do**: Read them from `softwarePublisher`. 4.x drops that section without a message.

### The Soap STS agent follows the deployment type of the state

- **What changed**: Whether the generic agent functions leave out `SoapSTSAgent` depends on the deployment type of the `state` they use, no longer on which other instances were created. Classic keeps it; other types leave it out.
- **What to do**: Nothing.

### A full import writes each JWT issuer once

- **What changed**: A 4.x full export holds issuers both under `agent` and `trustedJwtIssuer`. `importFullConfiguration` now writes each once, from `trustedJwtIssuer`.
- **What to do**: If you hand-edit such a file, edit the `trustedJwtIssuer` copy.

### Issuer imports read the old `agent` section

- **What changed**: `importOAuth2TrustedJwtIssuer`, `importFirstOAuth2TrustedJwtIssuer` and `importOAuth2TrustedJwtIssuers` of `frodo.oauth2oidc.issuer` also read issuers from the `agent` section of a 4.x agent export. The `trustedJwtIssuer` copy wins. The type of their `importData` is `OAuth2TrustedJwtIssuerImportData`.
- **What to do**: Nothing.

### Issuer functions no longer change your objects

- **What changed**: Imports and updates work on copies, so `_provider` and `_rev` stay in the objects you pass. A write that the server rejects for unknown top-level attributes is retried once without them, with a warning.
- **What to do**: Use the returned objects for what was written, not your input.

### `importFirstApplication` and `importFirstInternalRole` import one item

- **What changed**: In 4.x the facade methods imported every item of the data. They now import only the first, and still return an array.
- **What to do**: Call `frodo.app.importApplications` or `frodo.role.importInternalRoles` to import everything.

```ts
import { frodo } from '@rockcarver/frodo-lib';
import type { ApplicationExportInterface } from '@rockcarver/frodo-lib';

export async function run(data: ApplicationExportInterface) {
  await frodo.app.importFirstApplication(data, { deps: true }); // 4.x: all of them
  await frodo.app.importApplications(data, { deps: true }); // 5.0.0: all of them
}
```

### A rejected OAuth2 client is not re-sent without its secret

- **What changed**: `frodo.oauth2oidc.client.updateOAuth2Client` (and the imports and pushes that use it) no longer retries without `userpassword` or `secretLabelIdentifier` when the server rejects it. The write fails.
- **What to do**: Provide the secret, or a secret label that the server supports.

### Application reference checks skip odd script ids

- **What changed**: `frodo.app.readApplicationReferences`, `validateApplication(s)` and the application pull send no request for a script id that is not a plain name (with `/`, `..`, `${` or a control character). It is reported as unreadable.
- **What to do**: Nothing.

### A remote SAML provider with a different entity id in its metadata is refused

- **What changed**: If `entityId` differs from the `entityID` in the metadata, `createSaml2Provider`, `importSaml2Provider(s)`, `pushSaml2ProvidersConfig` and the imports that use them write nothing and report it. Before, the server created the provider named by the metadata.
- **What to do**: Make `entityId` and the metadata `entityID` the same.

### Legacy mapping writes keep what the tenant stores

- **What changed**: `updateMapping`, `createMapping`, the mapping imports, `updateSyncMappings` and `deleteMappings` of `frodo.idm.mapping` keep the other entries of `sync` as read, and do not store the derived `_id` and `syncAfter`. A returned legacy mapping has no `syncAfter`.
- **What to do**: Nothing, unless something reads those two fields from the stored configuration.

### A push refuses a script `file` that leaves its folder

- **What changed**: The pushes of connector mappings, managed objects and applications refuse a mapping or type script whose `file` goes up out of its folder, is absolute, starts with a drive letter or is not a text.
- **What to do**: Keep the script files inside the folder of the object.

### `generateRfc7523ClientAuthNArtefacts` returns a signed, valid JWT

- **What changed**: `frodo.admin.generateRfc7523ClientAuthNArtefacts` used to return a promise in `jwt`, and an `exp` of 300 seconds after 1970 (already expired). Now `jwt` is the token string and `exp` is five minutes from now.
- **What to do**: Remove workarounds that await `jwt` again or fix `exp`. Awaiting a string still works.

## Imports, exports and pushes

The `pull...Config`, `push...Config`, `pullJourneys` and `pushJourneys` functions (file sets) are new in 5.0.0. Entries about them matter if your code moves to them, or if you used a 5.0.0 prerelease.

A push reads the files of a file set through a reader that you supply: two asynchronous methods, `listDirectory` and `readFile`, both resolving `undefined` for something that is not there. This is one for a folder on disk, and a push of one ESV variable with it:

`config/esvs/variables/esv-zion-url.json`:

```json
{
  "_id": "esv-zion-url",
  "description": "Zion base URL",
  "expressionType": "string",
  "valueBase64": "${ESV_ZION_URL}"
}
```

```ts
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { frodo, state } from '@rockcarver/frodo-lib';
import type { FileSetReader } from '@rockcarver/frodo-lib';

const root = 'config';
const missing = (e: NodeJS.ErrnoException) => {
  if (e.code === 'ENOENT') return undefined;
  throw e;
};
const reader: FileSetReader = {
  async listDirectory(dir) {
    const entries = await readdir(path.join(root, dir), {
      withFileTypes: true,
    }).catch(missing);
    return entries?.map((e) => ({
      name: e.name,
      isDirectory: e.isDirectory(),
    }));
  },
  readFile: (file) => readFile(path.join(root, file), 'utf8').catch(missing),
};

// after you have set the host and signed in
state.setEnv('ESV_ZION_URL', 'https://zion.example.com');
for (const outcome of await frodo.cloud.variable.pushVariablesConfig(reader)) {
  if (outcome.error) console.error(outcome.id, outcome.error.message);
}
```

The push sends the value base64-encoded, as the platform stores it; you give it as plain text.

### File-set pulls write variables in place of secrets

- **What changed**: The file-set functions are new in 5.0.0. A pull to a file set writes `${TYPE_REALM_OBJECT_MEMBER}` where the tenant answers a secret, and reports each as a `notice` finding with the variable name. A push fails an object whose variable has no value.
- **What to do**: Give the values at push with `state.setEnv(name, value)` or `state.setEnvs({...})`, or call `state.setUseProcessEnvironmentForPlaceholders(true)` to fill them from the process environment.

A pulled file holds, for example:

```json
"userpassword": "${APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET}"
```

```ts
import { state } from '@rockcarver/frodo-lib';

state.setEnv('APP_ALPHA_MATRIX_CLIENT_CLIENT_SECRET', 'the-secret');
```

Use the name that the pulled file holds.

### `importConfigEntities` tries every entity

- **What changed**: Without a result callback, `frodo.idm.config.importConfigEntities` stopped at the first entity that failed. It now writes all the others, then throws one `FrodoError` whose `originalErrors` hold one error per failed entity.
- **What to do**: Do not assume that nothing after a failure was written. Read the nested errors. `importSubConfigEntity` and `removeSubConfigEntity` errors have one more nesting level.

### The save functions no longer change your object

- **What changed**: `frodo.utils.saveJsonToFile` and `saveToFile` added a `meta` header to the object you passed and deleted `_rev` and the modified properties (`lastModifiedBy`, `lastModifiedDate`, `modified`, `modifiedDate`, `lastChangeDate`, `lastChangedBy`, `lastChanged`, `createdBy`, `creationDate`, `createdDate`) from it. The file is the same as before, but your object stays untouched.
- **What to do**: If later code relied on the removal, call `frodo.utils.json.deleteDeepByKey(object, key, true)` for each key. If it relied on `meta`, call `frodo.utils.getMetadata()`.

### `importJourneys` with a callback reports each journey

- **What changed**: With a result callback, an invalid journey or a missing dependency no longer rejects the batch. The callback gets each imported journey, or an error that names the failed one. A journey that depends on a failed one is not written. The function returns the imported journeys. `importFullConfiguration` with a callback does the same.
- **What to do**: Count the errors your callback receives; the call resolving does not mean everything was imported.

```ts
import { frodo } from '@rockcarver/frodo-lib';
import type { MultiTreeExportInterface } from '@rockcarver/frodo-lib';

declare const importData: MultiTreeExportInterface;

await frodo.authn.journey.importJourneys(
  importData,
  { reUuid: false, deps: false },
  (error, journey) => {
    if (error) console.error(error.message);
    else console.log('imported', journey?._id);
  }
);
```

### A missing OAuth scope is a failed item

- **What changed**: Bulk exports, imports and deletes skipped an item without a word when the credential lacked a scope. It is now a failure with the code `INSUFFICIENT_SCOPE`: the callback gets it, or without a callback the call throws. A full export with a credential that lacks one section's scope now fails or reports that section.
- **What to do**: Grant the scope, or check `error.code === 'INSUFFICIENT_SCOPE'` and decide. "Not available in PingOne Advanced Identity Cloud" answers are still skipped in exports.

### `deleteSaml2Providers` tries every provider

- **What changed**: `frodo.saml2.entityProvider.deleteSaml2Providers` stopped at the first failure. It now tries all, then throws one `FrodoError` with one nested error per failed provider; every provider that could be deleted is gone.
- **What to do**: Read `originalErrors`, and do not treat the error as "nothing was deleted".

### `exportServers` tries every server

- **What changed**: `frodo.server.exportServers` (classic) now tries all servers before it throws one `FrodoError` with one nested error per failed server. Nothing is returned when a server fails, as before. The message is now `Error exporting servers` (it was `Error reading servers`).
- **What to do**: Update code that matched the old message or nested shape.

### Connector functions skip `connectorinfoprovider`

- **What changed**: `frodo.idm.connector.readConnectors`, `exportConnectors` and `deleteConnectors` now only handle ids that start with `provisioner.openicf/`. Before, an export held `provisioner.openicf.connectorinfoprovider` under the key `undefined`, and `deleteConnectors` deleted it.
- **What to do**: Manage connector servers with the connector server functions of `frodo.idm.connector`.

### Placeholder values are per state instance

- **What changed**: Values set with `state.setEnv` and `setEnvs` were shared by all states. Each state now has its own map: `createInstance` copies the `env` you give it, and `state.reset()` empties it.
- **What to do**: Set the values on every instance that needs them.

```ts
import { frodo, state } from '@rockcarver/frodo-lib';

state.setEnv('ESV_ZION_URL', 'https://zion.example.com');
const other = frodo.createInstance({ host: 'https://matrix.example.com/am' });
other.state.getEnv('ESV_ZION_URL'); // 4.x: the value. 5.0.0: undefined
```

### Unreadable script types are reported as failed

- **What changed**: `frodo.scriptType.exportScriptTypes` printed a line and exported a script type without the part it could not read. It now treats it as failed and leaves it out: without a callback it throws `Error exporting scriptTypes`, with the new optional result callback it reports the type and exports the rest. A missing engine configuration (404) is still not an error.
- **What to do**: Catch the error, or pass a callback: `exportScriptTypes((error, scriptType) => { ... })`.

### `mergeDeep` replaces values of different types

- **What changed**: `frodo.utils.json.mergeDeep` threw, or silently dropped the new value, when a key had different types in the two objects. The second value now wins: `mergeDeep({ a: 1 }, { a: { y: 2 } })` gives `{ a: { y: 2 } }`. `Date`, `Map`, `Buffer`, class instances and the like are replaced, not merged into, and `__proto__` is not copied.
- **What to do**: If your code relied on a thrown `TypeError` or on merging into a class instance (an `AxiosHeaders` for example), check types first or use the instance's own methods.

### A script that names a missing ESV is not written

- **What changed**: Functions that write a script or custom node (`frodo.script.createScript`, `updateScript`, `importScripts`, `frodo.authn.node.updateCustomNode` and imports that use them) refuse text with `&{esv.<name>}` when the tenant lacks that ESV (code `ESV_PLACEHOLDER_UNRESOLVED`), or when the ESVs cannot be read (`ESV_PLACEHOLDER_UNVERIFIED`). `esv.a.b` means the ESV `esv-a-b`. A placeholder with a default (`&{esv.a|x}`) is not checked.
- **What to do**: Create the variable or secret first, or call `state.setAllowUnresolvedEsvPlaceholders(true)` to write anyway.

### A file-set push refuses a missing ESV

- **What changed**: Every `push...Config` function checks all text of an object, files it refers to included, for `&{esv.<name>}` before writing it. A missing ESV fails that object's outcome with `ESV_PLACEHOLDER_UNRESOLVED` (or `ESV_PLACEHOLDER_UNVERIFIED`); the other objects are written. Imports check only scripts and custom nodes; the rest of `importFullConfiguration`, and `importConfigEntities`, is not checked.
- **What to do**: Create the ESVs first, or call `state.setAllowUnresolvedEsvPlaceholders(true)`.

### Imports send a service's `enabled` switch

- **What changed**: `frodo.service.importService`, `importServices` and the services step of `importFullConfiguration` removed `enabled` from each service entry. They now send it as the export holds it, so a disabled entry is sent as disabled. A tenant can refuse that with an error for the entry.
- **What to do**: Before importing, remove `enabled` from entries, or set it to what the tenant should have.

### Placeholder values with `$` are inserted as written

- **What changed**: `frodo.utils.readJsonFile`, `unSubstituteEnvParams` and `importConfigEntities` treated `$$`, `$&`, `` $` `` and `$'` in a value as replacement patterns (`pa$$word` became `pa$word`). Values are now inserted as written. `readJsonFile` also no longer reads a filled value again for another placeholder.
- **What to do**: Remove any doubling of `$` you added as a workaround.

### A file-set push fills a value inside a string as string content

- **What changed**: A `${NAME}` inside a JSON string of a file is filled so that the value stays inside the string: `ab"cd`, a line break or `C:\zion` no longer break the file or add members. A value that already reads as escaped JSON string content (`ab\"cd`, `line1\nline2`) is read as escaped, so `C:\temp` becomes `C:`, a tab and `emp`. Script and text files next to the JSON get the value as written.
- **What to do**: Write a backslash that must stay as two (`C:\\temp`). `frodo.utils.fillFileSetPlaceholders(text)` shows what a push would read, but does not refuse what a push refuses.

```ts
import { state } from '@rockcarver/frodo-lib';

state.setEnv('DIR', 'C:\\temp'); // the value is C:\temp: the tenant gets C:<tab>emp
state.setEnv('DIR', 'C:\\\\temp'); // the value is C:\\temp: the tenant gets C:\temp
```

### A placeholder without quotes must be one JSON value

- **What changed**: A file of any pushed type may use a placeholder without quotes for a whole value (`"count": ${COUNT}`, `"enabled": ${FLAG}`). The filled value must be exactly one JSON value; a member name cannot hold a placeholder, and a member name cannot appear twice once filled.
- **What to do**: Put text placeholders in quotes.

```text
"count": ${COUNT}          // COUNT=600 is fine
"description": "${TEXT}"   // text needs the quotes
```

### IDM configuration pushes fill a placeholder once

- **What changed**: Pushes of IDM configuration (such as managed objects, endpoints, email provider) fill `${NAME}` once, when the file is read. In JSON, `\${NAME}` and a value that itself contains `${...}` are sent as text. In script and text files (of endpoints, schedules, managed objects, terms and conditions), only names the state holds are filled, and `\${NAME}` is sent with its backslash. ESVs named by filled text are checked. `importConfigEntities` and `importSubConfigEntity` still fill what you pass them.
- **What to do**: Write `${NAME}`, not `\${NAME}`, where it must be filled. Do not pass the result of a `merge...Config` function to `importConfigEntities`.

### Schema property updates keep everything they do not change

- **What changed**: `frodo.idm.managed.schema.updateManagedObjectSchemaFlatProperty` and `updateManagedObjectSchemaRelationshipProperty` rebuilt the property from a model, dropping fields such as `policies`, `usageDescription` or extra resource collections. They now change only what you name. A change that would delete unknown fields is refused. New `mergeManagedObjectSchemaPropertyFields` and `mergeManagedObjectSchemaRelationshipPropertyFields` show the result without writing.
- **What to do**: To replace a property as a whole, call `frodo.idm.managed.schema.updateManagedObjectSchemaProperty(type, name, definition)`, which writes it. (`setSchemaProperty` only changes a schema object that you hold; you write the object yourself.)

### `setSchemaProperty` changes the required list only for a boolean `required`

- **What changed**: A definition without `required` removed the property from the type's required list. Now only `required: true` adds it and `required: false` removes it. `updateManagedObjectSchemaFlatProperty` changes the list only when your changes contain a boolean `required`, and no longer appends to the `order` of the type.
- **What to do**: Put `required: false` in a definition that should remove the name.

### A write refused with an empty attribute list is not retried

- **What changed**: On "400 Invalid attribute specified" the library retries without the attributes the server does not list. With an empty or unusable list it wrote an empty object. It now writes nothing again and throws. Affects updates of social identity providers, admin federation providers, OAuth2 clients, trusted JWT issuers and journey imports (nodes and trees), and the create and import functions that use them.
- **What to do**: Fix the object so the server accepts it.

### A write whose attributes are all refused is not retried

- **What changed**: The same retry, when the server's list names attributes of which your object has none, wrote nothing but `_id` and `_type` over the stored object. It now throws.
- **What to do**: Fix the object.

### File-set pulls treat more member names as secrets

- **What changed**: Pulls of connector definitions, remote proxies, connector servers and IDM authentication treat `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` and `token` as secrets, in any case and with or without `_` and `-`, in addition to `key`, `secret`, `password`, `sharedKey` and `clientSecret`. Connector definitions and remote proxies get an ESV reference in place of the value; connector servers and IDM authentication refuse the object when the member holds a clear value.
- **What to do**: Put the values into the referenced ESVs, or move them to an ESV in the tenant and pull again.

### A further set of member names are secrets

- **What changed**: Also `proxyPassword`, `httpProxyPassword`, `trustStorePassword`, `alternateKeyStorePassword`, `clientCertPassword`, `domainConnectPassword`, `keyPassword`, `passphrase`, `credentials`, `customSensitiveConfiguration`, `secretKey`, `secretAccessKey`, `refreshToken`, `authToken`, `bearerToken`, `oauthClientSecret`, `oauthRefreshToken`, `adminApiKey`, `aicClientPrivateKey`, `jwtKey`, `jwtPem` and `toolsInventoryUrl`. The pulls handle them as above; connector servers, IDM authentication, service objects and telemetry exporters refuse an object that holds one in the clear.
- **What to do**: Create the ESVs (or set the variables) that the pulled files name.

### An empty secret member is not a secret

- **What changed**: A `null` or empty text in such a member no longer makes the connector server or IDM authentication pull refuse the object; it is written as the tenant has it.
- **What to do**: Nothing.

### `pushKbaConfig` takes only the reader

- **What changed**: The optional result callback of `frodo.idm.config.pushKbaConfig` is gone. JavaScript ignores it silently; TypeScript refuses it. This function exists only since 5.0.0 prereleases.
- **What to do**: Drop the argument and check `error` in the returned outcomes; read the result with `frodo.idm.config.readConfigEntity('selfservice.kba')`.

### The endpoint pull skips Identity Governance endpoints

- **What changed**: In an environment known to have Identity Governance, `frodo.idm.config.pullEndpointsConfig` writes no files for `endpoint/iga-api`, `endpoint/igaapi` and `endpoint/igaScheduleHandler`. It still owns the `endpoints` folder, so a caller that cleans owned folders removes older files of them.
- **What to do**: Nothing.

### A full export keeps the services it can read

- **What changed**: With a result callback, `frodo.config.exportFullConfiguration` left out all services of a realm when one could not be read. Now only that one is left out and reported.
- **What to do**: Check the reported failures.

### A full import writes SAML2 providers before circles of trust

- **What changed**: `frodo.config.importFullConfiguration` imported circles of trust first, so members that did not exist yet were dropped.
- **What to do**: Nothing.

### Partial IDM entity imports no longer fill tenant content

- **What changed**: `frodo.idm.config.importSubConfigEntity` fills `${NAME}` only in the object you pass; `removeSubConfigEntity` fills nothing. Before, literal `${NAME}` text of the tenant was filled with state values.
- **What to do**: Fill the object you pass; give `removeSubConfigEntity` the name as the tenant holds it.

### Imports fill a value inside a JSON string by the same rule

- **What changed**: `frodo.utils.readJsonFile`, `unSubstituteEnvParams` (on JSON text), `importConfigEntities` and `importSubConfigEntity` follow the rule of the pushes: a value that reads as escaped is read as escaped, every other value is taken as is (before, `ab"cd` or a line break broke the file).
- **What to do**: Write a backslash that must stay as two where the value reads as escaped (`C:\\temp`).

### `readJsonFile` refuses a placeholder that adds or names a member

- **What changed**: `frodo.utils.readJsonFile` reads placeholders like a file-set push: an unquoted placeholder must be one JSON value, and a member name cannot hold one. Before, a value such as `1, "b": 2` added a member.
- **What to do**: Quote the placeholder, or give one JSON value.

### Exports find placeholder values that hold quotes or backslashes

- **What changed**: `frodo.idm.config.exportConfigEntity`, `exportConfigEntities`, `readSubConfigEntity` and `frodo.utils.substituteEnvParams` (on JSON text) now put `${NAME}` back also for a value with a quote, backslash or line break, longest value first. The configuration exports replace text only, so a number or boolean that equals a value stays.
- **What to do**: Nothing. A warning names a variable whose value is left in the file.

### `require( 'x' )` with blanks counts as a library script

- **What changed**: Pulls, script and journey exports with dependencies, and `frodo.script.getLibraryScriptNames` now find a library script referenced with spaces inside the parentheses, and fail the export when the tenant does not hold it.
- **What to do**: Nothing.

### A file-set push reports a misspelled folder

- **What changed**: When a folder the push reads is missing but one differs only in case or Unicode form (`esvs/Variables` for `esvs/variables`), the push fails and names both. Before, the files were silently left out. The first folder of a path cannot be checked.
- **What to do**: Rename the folder.

### Request types travel with their request forms

- **What changed**: A call of the export and import functions of `frodo.cloud.iga.requestType` without options now includes the request forms (with options, only with `deps: true`). On import, a form is matched by id, then by name, so it is not duplicated. With force update off, `updateRequestForm` and `updateRequestType` return `null` when nothing changes.
- **What to do**: To keep the forms of the target, pass options with `deps: false`; handle `null` results.

### `importJourneys` writes inner journeys first

- **What changed**: `frodo.authn.journey.importJourneys` now writes a journey after the journeys of the batch that it needs, also when the inner journey is already installed.
- **What to do**: Nothing, unless you relied on the order of your data.

### A journey is not written when its inner journey failed

- **What changed**: With a result callback, a journey whose inner journey of the batch failed is reported as failed (naming the inner one), even if that inner journey is installed. Before, it was written and reported as imported.
- **What to do**: Fix the inner journey and import again.

## Cloud environment, promotion, logs

### `promoteConfiguration` now really promotes

- **What changed**: In 4.x `frodo.cloud.env.promotion.promoteConfiguration` sent its request to the lock endpoint and never promoted anything. It now calls the promotion endpoint.
- **What to do**: Review every caller before you run it, because it now changes the higher environment.

### Lock and unlock return a `LockStatus` and can wait

- **What changed**: `lockEnvironment` and `unlockEnvironment` return a `LockStatus` (the `LockResponse` type is gone). They, `promoteConfiguration` and `rollbackPromotion` take `wait`, `pollInterval` and `timeout`; the `promotionId` of `unlockEnvironment` is optional. In the types, `PromotionStatus` is now the union of status names, and the former object type is `PromotionStatusResponse`.
- **What to do**: Update type names, and read the lock result from the returned status.

```ts
import { frodo } from '@rockcarver/frodo-lib';

const before = await frodo.cloud.env.promotion.readLockStatus();
if (before.result !== 'unlocked') throw new Error('Locked by somebody else');
const status = await frodo.cloud.env.promotion.lockEnvironment(true);
console.log(status.result, status.promotionId); // 'locked' <id>
// ... your work ...
await frodo.cloud.env.promotion.unlockEnvironment(status.promotionId, true);
```

### A lock or unlock that ends in `error` throws

- **What changed**: When the tenant answers `lockEnvironment` or `unlockEnvironment` with the result `error`, the call throws a `FrodoError`, also without `wait`. It used to return that status.
- **What to do**: Replace a test for `result === 'error'` with `try`/`catch`.

### Waiting promotion and restart calls read the status first

- **What changed**: `lockEnvironment`, `unlockEnvironment` and `frodo.cloud.startup.applyUpdates` with `wait` join an operation that is already under way instead of requesting it again; a lock you did not request may belong to another promotion. `promoteConfiguration` and `rollbackPromotion` with `wait` never join: when an operation is `RUNNING` they throw and send nothing.
- **What to do**: Do not assume that you own the lock that `lockEnvironment(true)` returns.

### The Log API functions pace themselves and report rate limits

- **What changed**: A 429 answer ends `tail`, `fetch`, `getLogSources` and `searchEvents` of `frodo.cloud.log` with a `FrodoError` with the code `LOG_API_RATE_LIMITED` and, when the answer had the headers, `rateLimit`. `tail` no longer waits and retries; `fetch` and `getLogSources` wait for the window and try once more. `tail` and `fetch` return `rateLimit` in their page. `searchEvents` spreads its requests over the window and uses at most half the limit (option `rateLimitShare`), so a long search can take twice as long.
- **What to do**: Handle the error, and wait until `error.rateLimit.resetAt` before you call `tail` again.

```ts
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

try {
  await frodo.cloud.log.tail('am-authentication', '');
} catch (error) {
  if (!(error instanceof FrodoError) || error.code !== 'LOG_API_RATE_LIMITED')
    throw error;
  console.log(error.rateLimit?.resetAt); // milliseconds since 1970
}
```

### Log paging parameters are optional

- **What changed**: `frodo.cloud.log.fetch` takes `cookie`, `txid` and `filter` as optional arguments, `tail` takes `cookie`. In MCP calls `pageToken` now works as the cookie, where it was dropped before.
- **What to do**: Nothing. To page through MCP results, pass the returned `nextPageToken` as `pageToken`.

## Themes, organizations, roles, paging

### Themes, password policy and organization privileges of a sub-realm are refused

- **What changed**: The theme writes and deletes of `frodo.theme` (`createTheme`, `updateTheme`, `updateThemeByName`, `updateThemes`, `importThemes` and the three deletes) refuse a sub-realm; `pullThemesConfig` leaves it out with a finding, `pushThemesConfig` fails it, and imports report themes they cannot write there. The password policy and the organization privileges of a sub-realm are refused too. On Identity Cloud the theme writes refuse a realm written as a path such as `alpha/x`.
- **What to do**: Use themes of the realm itself. A sub-realm can have the name of another realm, so 4.x could write under the wrong key.

### The theme functions take the last name of a realm as its key

- **What changed**: A realm written `/alpha` or `alpha/` is now the key `alpha`. 4.x took the text as it was, so themes could be stored under a key such as `/alpha` or `parent/child`, which is no longer read.
- **What to do**: Write such themes again under the realm, or remove the old key from the theme document.

### Sub-realms are addressed by their path (ForgeOps and classic)

- **What changed**: A pull of every realm asks for `parent/child` (it asked for `child`, a realm directly below root). A push of every realm also pushes the folder `realms/parent/child`. A sub-realm named like a type folder (`themes`, `journeys`, ...) has no folder of its own and is refused.
- **What to do**: Pass `parent/child` for a sub-realm, and check what a push of every realm sends.

### A pull of every realm no longer reads organization privileges of sub-realms

- **What changed**: `pullOrgPrivilegesConfig` of every realm skips `<child>OrgPrivileges`, and the folder `org-privileges` is then owned by the set, so a tool that removes what the set lacks removes a file of that name left by an earlier pull.
- **What to do**: Pull the privileges of a sub-realm by name where you need them, and keep a copy of older files.

### `readInternalRoles` and `queryInternalRoles` follow every page

- **What changed**: 4.x read one page of 1000 roles. With more than 1000 internal roles you now get them all, and `exportInternalRoles` and `deleteInternalRoles` act on all of them.
- **What to do**: Check a bulk delete against a tenant with more than 1000 roles: it now deletes more.

### A page that cannot be read ends a paging loop with an error

- **What changed**: `updateManagedObjectsProperties`, `deleteManagedObjects`, `queryManagedObjects`, `queryRelatedManagedObjects` of `frodo.idm.managed` (and their `frodo.idm.managedSystem` twins) and `frodo.idm.organization.readOrganizations` could repeat a failed page request forever. The first failed page now ends the call with an error. Pages already patched or deleted stay so; the delete-all functions delete nothing when a read fails.
- **What to do**: Handle the error, and run again after the cause is fixed.

### `frodo.role` no longer handles the seven internal system roles

- **What changed**: `openidm-admin`, `openidm-authorized`, `openidm-cert`, `openidm-prometheus`, `openidm-reg`, `openidm-tasks-manager` and `platform-provisioning` are left out of lists, exports and pulls of `frodo.role` and of `frodo.config.exportFullConfiguration`, and every read, write or delete of one through `frodo.role` is refused, also in other spellings (case, width, dashes, hidden characters) and also for a custom role whose id folds onto one.
- **What to do**: Use `frodo.roleSystem.readInternalSystemRole`, `readInternalSystemRoles` and `deleteInternalSystemRole`. Nothing updates a system role.

```ts
import { frodo } from '@rockcarver/frodo-lib';

const role =
  await frodo.roleSystem.readInternalSystemRole('openidm-authorized');
```

## MCP

### MCP tool results mask secrets

- **What changed**: Results of the tools of `frodo.mcp.createService` show secret members, private keys, credential headers and credentials in URLs as `<frodo:masked>`. Calls that read a secret value, decrypt, or return login tokens are masked whole. References (`&{esv.name}`, `${NAME}`) stay. Direct facade calls are not masked. A call that creates a secret, such as a log API key, still returns it.
- **What to do**: If a client really needs the values, call `state.setShowSecretsInToolResults(true)` before starting the service. No tool can turn it on.

```ts
import { frodo, state } from '@rockcarver/frodo-lib';

state.setShowSecretsInToolResults(true); // only if the client needs real values
export const service = frodo.mcp.createService();
```

### A write that carries the mask keeps the stored secret or is not sent

- **What changed**: A `PUT` that holds `<frodo:masked>` reads the stored object and sends the stored value instead. If it cannot (a create, `POST`, `PATCH`, no stored value, or a change of a host or URL next to it), nothing is sent and the error code is `MASKED_VALUE_NOT_KEPT`. This applies to every caller, so the literal text `<frodo:masked>` cannot be stored.
- **What to do**: To change a secret, or the destination it goes to, send the real value.

### MCP bulk calls report items and take no `resultCallback`

- **What changed**: The MCP runtime passes its own callback, so `resultCallback` is gone from the capability descriptors and a named argument of that name is rejected. If items fail, the result has `partial: true` and `itemResults` (counts and up to 50 failures), and the other items are still written.
- **What to do**: Remove `resultCallback` from named calls, and read `partial` and `itemResults`.

### MCP list and search results say whether they are complete

- **What changed**: These results start with `truncated`, `returned` and `total` (plus `nextPageOffset` or `nextPageToken` and a `warning` when cut). `total` is `null` when the platform does not say. `cloud.log.tail` has no `truncated`; `cloud.log.searchEvents` with deduplication has a `warning` instead.
- **What to do**: Check `truncated` before you count `data`, and update parsers that read `metadata.pagination` (its `isPartial` and `hasMore` now follow the same rule).

### 17 MCP capabilities now list their parameters

- **What changed**: They listed none, so `namedArgs` were passed as one object. The names now map to positions: `admin.executeRfc7523AuthZGrantFlow`, `admin.generateRfc7523AuthZGrantArtefacts`, `admin.generateRfc7523ClientAuthNArtefacts`, `admin.trainAA`, `authz.policySet.createPolicySet`, `authz.policySet.deletePolicySet`, `cloud.env.readServiceAccountScopes`, `idm.crypto.decrypt`, `idm.script.compileScript`, `idm.script.evaluateScript`, `idm.system.readSystemStatus`, `oauth2oidc.endpoint.accessToken`, `accessTokenRfc7523AuthZGrant`, `authorize`, `clientCredentialsGrant`, `deviceAuthorizationRequest` and `getTokenInfo`. `script` of `evaluateScript` and `compileScript` must be a string.
- **What to do**: Pass the parameters by name (`namedArgs`) or in order (`positionalArgs`).

### 25 MCP capabilities renamed or reordered their parameters

- **What changed**: They now match the signature. Old names are rejected: `importData` of `authz.policySet.updatePolicySet` is `policySetData`, `mappingData` of `idm.mapping.updateSyncMappings` is `mappings`, `allThemesData` and `realm` of `theme.updateThemes` are `themeMap`, and `{{` of `idm.crypto.encryptMap` and `decryptMap` is `map`. The bracketed names of the `idm.managed.schema` property functions lost their brackets. The order changed for `agent.importAgents`, `authn.journey.getTreeDescendents`, `cloud.adminFed.createAdminFederationProvider`, `saml2.circlesOfTrust.importCirclesOfTrust`, `saml2.entityProvider.updateSaml2Provider` and the IGA imports (certification templates, events, glossary schemas, request forms, request types). The `pageSize` or `credentialOverride` that three capabilities documented is now refused.
- **What to do**: Read the parameter list from `frodo_describe_capability` and update saved named and positional calls.

### MCP positional arguments are type checked

- **What changed**: `positionalArgs` are now checked against schemas that the capability sets explicitly, as `namedArgs` already were (`null` or missing values are skipped).
- **What to do**: Pass values of the declared type.

### MCP "skills" are called capabilities

- **What changed**: The tools `frodo_find_skills` and `frodo_describe_skill` are now `frodo_find_capabilities` and `frodo_describe_capability`. `skillId` is `capabilityId`, `skillIdPrefix` is `capabilityIdPrefix`, the result array `skills` is `capabilities`, `skillCount` of `frodo_discover` is `capabilityCount`, and `toolName` is gone from a capability descriptor. No old names are kept.
- **What to do**: Update MCP client configurations, permission rules such as `mcp__<server>__frodo_find_skills`, saved prompts and code that reads these fields. A `skillIdPrefix` argument is silently ignored.
