# Contribute to Frodo Library (frodo-lib)

Any direct commits to the repository are not allowed. Pull requests (PR) are most welcome. Please fork this repo and develop and test in that fork. Once you feel ready, please create a PR. For any major changes, please open an [issue](https://github.com/rockcarver/frodo-lib/issues) first to discuss what and why you'd like to change.

## Developing

### Forking this repo

Please refer to these couple of excellent resources for getting started with forking the repo and contributing to github open source projects in general. These are great reads not only for someone new to this, even regular github contributors may find some great tidbits of information.

- [https://github.com/firstcontributions/first-contributions](https://github.com/firstcontributions/first-contributions)
  Also take a look at [Additional material](https://github.com/firstcontributions/first-contributions/blob/master/additional-material/git_workflow_scenarios/additional-material.md) towards the end, as there are some good tips on that page.

OR

- [https://www.dataschool.io/how-to-contribute-on-github/](https://www.dataschool.io/how-to-contribute-on-github/)

### Prerequisites

- Node.js 22.12 or later (the CI matrix runs 22, 24, and 26)
- npm (included with Node.js)
- A GUI editor is highly recommended. The current developers use [VSCode](https://code.visualstudio.com/), but you are welcome to use others, like [Atom](https://atom.io/) or [Sublime](https://www.sublimetext.com/), etc. The repository contains configuration files for VSCode's [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) and [prettier](https://prettier.io/) add-ons, which will automatically lint the code and apply coding styles when using VSCode. The same files may work for other editors with similar add-ons, but this has not been tested.

### Clone the repo and install dependencies

```console
git clone https://github.com/rockcarver/frodo-lib.git
cd frodo-lib
npm ci
```

### Build

```console
npm run build
```

For how the build toolchain works — what each tool does and why, bundler
configuration details (including the axios dts patch), the
TypeScript version policy, and dependency-automation mechanics — see
[BUILD-ENV.md](BUILD-ENV.md).

### Develop

To automatically build as you develop, use:

```console
npm run dev
```

### Before submitting a PR

Before you submit a PR, make sure your code follows the frodo code formatting conventions, type checks, and all the existing and your new tests are passing.

```console
npm run check
npx tsc --noEmit
npm test
```

`npm test` runs on the sources (ts-jest), so no build is needed first, except for two tests in `src/api/BaseApi.connectionReuse.test.ts` that start a child process against `dist/` and for `src/packedPackage.test.ts`, which packs the package and installs the tarball offline (build once before the first full run; without a build these tests fail, they never skip); otherwise `npm run build` is only needed to check the bundle, for example after a dependency change. `npm run test:packed` runs the packed checks without Jest. Run a subset with `npm run test:only -- <path pattern>`. Always go through these scripts: a bare `npx jest` fails because it lacks the `--experimental-vm-modules` flag. The directory you clone into must be named `frodo-lib`, because `src/utils/AutoSetupPolly.ts` finds the recordings through that path segment.

Do not edit `CHANGELOG.md` in a PR. It is generated at release time from what merged since the last release (the `Generate and promote AI changelog` step of `.github/workflows/pipeline.yml`), so write a clear PR title and description. The typedoc output in `docs/` is regenerated and committed by the same release job, so do not edit it either.

A pull request that changes only documentation, decision records, skills or instruction files skips the long test matrix; a fast `Validate guidance` job still checks the records, the skills and `AGENTS.md`, and `Test gate` waits for it. Any other file starts the full suite. [PIPELINE.md](PIPELINE.md) lists what counts as which.

### Testing with recorded HTTP traffic

Unit tests in frodo-lib replay recorded HTTP responses instead of calling a real environment, and consumers such as frodo-cli use the same machinery for their own tests. The [record and replay developer guide](RECORD_REPLAY.md) covers both the process-wide mechanism (`FRODO_MOCK`) that tools use and the in-process Jest helper (`autoSetupPolly()`, `FRODO_POLLY_MODE`) that frodo-lib's own tests use. Read it before changing anything in `src/utils/SetupPollyForFrodoLib.ts`, `src/utils/PollyUtils.ts` or `src/utils/AutoSetupPolly.ts`, and update it in the same PR.

### Code structure and conventions

Frodo Library adheres to the following folder and file structure:

```preformated
├── dist                     Build output (generated, gitignored): index.mjs
│                            (the one ES module build, which `require` and
│                            `import` both load) and its type declarations
│                            (index.d.mts, and a copy index.d.cts).
├── docs                     Typedoc generated documentation (committed by the
│                            release job).
├── examples                 Sample code how to use the library.
├── resources                Resource files.
├── scripts                  Build scripts: help generation, the post-build
│                            step for dist/, the types deprecation banner,
│                            the axios types patch, the packed-package
│                            checks (pack-smoke).
├── src                      Source files.
│   ├── api                  Api layer modules. Abstraction of platform
│   │   │                    REST APIs.
│   │   ├── classic          Classic deployment api layer modules.
│   │   └── cloud            Cloud api layer modules.
│   ├── ext                  External modules, which cannot be consumed
│   │                        as npm packages.
│   ├── lib                  Home of FrodoLib.ts (the facade) and the
│   │                        generated Help.ts.
│   ├── mcp                  Capability registry, policy and tool runtime
│   │                        behind frodo-cli's MCP server.
│   ├── ops                  Ops layer modules. This is the library layer.
│   │   │                    Business logic goes here.
│   │   ├── classic          Classic ops layer modules.
│   │   ├── cloud            Cloud ops layer modules.
│   │   ├── internal         Helpers shared by ops modules. Not exposed on
│   │   │                    the facade.
│   │   └── templates        Templates of different object types and schema.
│   ├── shared               Shared modules (state, constants).
│   ├── test                 Test resources. Tests sit next to the module they
│   │   │                    test.
│   │   ├── mock-recordings  Mock recordings (Polly.js).
│   │   ├── mocks            Old mock engine and mock files still in use
│   │   │                    for some tests.
│   │   ├── setup            Staging helpers for recorded tests.
│   │   ├── snapshots        Snapshot files (Jest).
│   │   └── utils            Test utilities.
│   └── utils                Utility modules.
├── test                     Jest setup (Polly replay integrity guard) and
│                            the probes of the packed-package checks
│                            (pack-smoke).
└── types                    Type declarations (generated, gitignored).
```

#### Code conventions

Most of Frodo Library's functionality is manipulating configuration of a Ping (formerly: ForgeRock) Identity Platform instance. Most of the configuration is stored in configuration and other objects, which can be managed individually.

To create a good and consistent developer experience for library users, library developers should follow these conventions:

##### Public API surface

The package root exports only `frodo`, `state`, `FrodoError`, and types. (The build adds one interoperability key, `'module.exports'`, to the built JavaScript only, for `require()`: [decisions/0020](decisions/0020-frodo-lib-ships-one-es-module-build-that-commonjs-programs-can-require.md).) Add new runtime capabilities to the facade (`frodo.<domain>...`), not as package-root exports. Do not use wildcard value re-exports (`export * from`) in `src/index.ts`.

The MCP capability registry infers a method's operation type from its name prefix: `create`, `count`, `read` (a plural name reads all), `update`, `delete`, `query` or `search`, `list`, `export`, `import`, and `pull` and `push` for file sets (a `pull` is classed as an `export`, a `push` as an `import`: [the naming of pull and push](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md)). Any other name is a "special" capability and needs a reviewed entry in `src/mcp/CapabilityMetadata.ts`; the capability registry test fails until it has one (pure helpers are usually marked `excluded: true` with a reason). A conventionally named method only needs an entry when the inferred defaults are wrong.

A bulk method may take a trailing `resultCallback` that reports each item (a failed item does not stop the others). An MCP caller cannot send a function, so the registry never offers that parameter and the tool runtime passes a collecting callback in its place: the tool result keeps its shape, and when at least one item failed it also carries `partial: true` and `itemResults` (the failed items, with their `INSUFFICIENT_SCOPE` or other code, and the number of items that succeeded). This needs no entry in `src/mcp/CapabilityMetadata.ts`: the callback is found in the signature of the method (`src/lib/Help.ts`), and `src/mcp/CapabilityRegistry.resultCollector.unit.test.ts` fails for a method that takes a result callback and would not get a collector. Name the parameter `resultCallback`.

##### Managing objects - CRUDQ

Adopt CRUDQ naming for object manipulation:

| Action | Examples                      | Comments                                                 |
| ------ | ----------------------------- | -------------------------------------------------------- |
| create | createJourney                 | Create should fail if object already exists.             |
| read   | readJourney readJourneys      | Read one or all objects of a kind.                       |
| update | updateJourney                 | Update object if it already exists, create it otherwise. |
| delete | deleteJourney, deleteJourneys | Delete one or all objects of a kind.                     |
| query  | queryJourneys                 | Query objects.                                           |
| export | exportJourney, exportJourneys | Export one or all objects of a kind.                     |
| import | importJourney, importJourneys | Import one or all objects of a kind.                     |
| pull   | pullKbaConfig                 | Read from the tenant, return a file set and findings.    |
| push   | pushKbaConfig                 | Push a file set from a reader to the tenant.             |

##### Managing properties

Use getters and setters for property manipulation.

| Action | Examples              | Comments                                              |
| ------ | --------------------- | ----------------------------------------------------- |
| get    | getJourneyDescription | Retrieve an individual property of an object.         |
| set    | setJourneyDescription | Set the value of an individual property of an object. |

##### Managing status

Some objects support status. Avoid using getters and setters for status if possible.

| Action  | Examples       | Comments                |
| ------- | -------------- | ----------------------- |
| enable  | enableJourney  | Enable a configuration. |
| disable | disableJourney | Disable a configuration |

##### Everything else

Pick meaningful function names. It's OK for them to be long, as long as they convey their purpose.

### Writing a new ops module

Adding support for another kind of platform object follows the same steps every time. Copy a neighbour, for example `src/api/ScriptTypeApi.ts` and `src/ops/ScriptTypeOps.ts`.

1. **The api layer.** `src/api/<Name>Api.ts` (in `cloud/` or `classic/` when the endpoints exist for one deployment type only) holds the URL templates, the API version, the skeleton types and one function per endpoint. Each function takes one options object that ends in `state` and sends the request through a `generate*Api` helper from `BaseApi.ts`.
2. **The ops layer.** `src/ops/<Name>Ops.ts` (same `cloud/` and `classic/` rule) holds the business logic. It exports a `type <Name>` with one method signature per public function, each with TSDoc (`@param`, `@returns`); a default export `(state: State): <Name> => ({ ... })` that delegates to the standalone exported functions; and those functions, which take one options object ending in `state`. Wrap a failure from the api layer in `throw new FrodoError('Error reading X', error)` so the cause is kept; a bare `Error` is for argument guards only. Print through `src/utils/Console.ts` (`printMessage`, `verboseMessage`, `debugMessage`, `createProgressIndicator`), never `console.*`.
3. **Register it** in `src/lib/FrodoLib.ts`: import the factory and the type, add the type to `Frodo`, and add the instance in `FrodoLib()`. A module that is not registered cannot be reached by library users.
4. **Name the methods with the convention** (see above). A method with any other name needs a reviewed entry in `src/mcp/CapabilityMetadata.ts`.
5. **Regenerate the help metadata.** The TSDoc of the public type feeds `src/lib/Help.ts` (the parameter descriptions the MCP capability registry reports). Run `npm run generate-help` (`npm run build` does it too) and commit the result; never edit `Help.ts` by hand.
6. **Test it.** A `<Name>Ops.unit.test.ts` with fakes needs no tenant. A recorded `<Name>Ops.test.ts` calls `autoSetupPolly()` and replays HTTP from `src/test/mock-recordings`; recording needs a real tenant (`npm run test:record <Name>`, see [RECORD_REPLAY.md](RECORD_REPLAY.md) and the header of any recorded test), so say in the PR when a test still needs one. Snapshots are updated only for an expected change.
7. **Migration.** A removed or deprecated public function goes into the target major's section of [MIGRATION.md](MIGRATION.md), and the "Breaking changes and migration" summary in [.github/README.md](.github/README.md) stays short and links there.
8. **Check.** `npm run check`, `npx tsc --noEmit` and `npm run test:only -- <Name>`.

If the module is for a configuration type that the generic code of its family also reads (an agent type with a module of its own, for example), give the type one owner. In the same pull request, add the type to `AGENT_TYPES_WITH_OWN_MODULE` in `src/ops/AgentOps.ts` (agent types), give it its own key in a full export (`FullRealmExportInterface` in `src/ops/ConfigOps.ts`) and its row in the guard test `src/ops/ConfigOps.ownModules.unit.test.ts`, and change the generic code of the family to skip the type while it still accepts it on import, so that earlier exports keep importing. Otherwise a full export holds every object of the type twice. Changing the owner of a type goes in steps (add and release the new owner, make the generic code tolerant of the old layout, then let go of the generic code) and is a [MIGRATION.md](MIGRATION.md) item. See [core 0022 A configuration type has one owner in every layer](decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md).

### Adding a configuration type to the file-set registry

A configuration type that is pulled into a folder of files and pushed back from it has one owner ([a configuration type has one owner in every layer](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md)), a pull and a push on the facade ([the naming of pull and push](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md)), a pure split and merge in its module, and one descriptor in the list in `src/ops/ConfigTypeRegistry.ts` ([the library turns configuration into file sets and back through the type's own read and write and never touches the file system](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)). The KBA configuration (`pullKbaConfig`, `pushKbaConfig`, `splitKbaConfig`, `mergeKbaConfig` and `kbaConfigType` in `src/ops/IdmConfigOps.ts`) is the pattern for a type that has one object in one file: copy it and change what differs, which is the id of the entity, the path of its file, the two order numbers and whether the file keeps `_rev`. The access, audit, UI and e-mail provider configurations (`accessConfigType`, `auditConfigType`, `uiConfigType` and `emailProviderConfigType`, in the same module) are four more of them. The IDM authentication configuration (`pullIdmAuthenticationConfig`, `idmAuthenticationConfigType`, which is written with `updateConfigEntity`), the connector servers (`pullConnectorServersConfig`, `connectorServersConfigType`, whose split reports a secret that is in the clear) and the cookie domains of Cloud (`pullCookieDomainsConfig`, `cookieDomainsConfigType`) are three more: the first two are in the same module, and the cookie domains are the first type outside `IdmConfigOps`, owned by `src/ops/cloud/EnvCookieDomainsOps.ts` (`frodo.cloud.env`). The UI locales (`pullLocalesConfig`, `pushLocalesConfig`, `splitLocalesConfig`, `mergeLocalesConfig` and `localesConfigType`, in the same module) are the pattern for a type that has a list of objects, one file for each in a folder: copy them and change what differs, which is the folder, the prefix of the id, the query that reads the objects, the two order numbers and whether the files keep `_rev`. The four functions and the descriptor are named from the verb and the English name of the type in Pascal case, with `Config` once (`pullAccessConfig`, `splitAuditConfig`, `mergeUiConfig`, `pushEmailProviderConfig`, `emailProviderConfigType`), and not from the key, which is the word that the type goes by in lower case (`access-config`, `audit`, `ui-config`, `email-provider`, `kba`). The content security policies (`pullCspConfig`, `pushCspConfig`, `splitCspConfig`, `mergeCspConfig` and `cspConfigType`, in `src/ops/cloud/EnvContentSecurityPolicyOps.ts`) are the pattern for a type with two objects in one file that takes options (the overrides of a pull and the name of the policy of a push: properties of the options object of the module functions, `{ overrides, state }` and `{ reader, policy, state }`, and optional parameters of the facade methods, `pullCspConfig(overrides?)` and `pushCspConfig(reader, policy?)`), and the terms and conditions (`pullTermsAndConditionsConfig` and the others, in `IdmConfigOps.ts`) for a type whose object has companion files: the JSON refers to each with `{ "file": ... }`, the names are made with `nameInStem` and `nameInFolder`, a reference is read with `referencedFilePath` and is never made by a placeholder (the reference after the fill has to be the one that the file writes but for the escape `\\${` that a pull wrote and the fill takes off, so that no placeholder, written however, can make a path, and no message holds the reference), and a pull that cannot write all of the files gives no file and one `refused` finding. The internal roles (`pullInternalRolesConfig` and the others, in `InternalRoleOps.ts`) are the second type with a list of objects, the first whose files are named after something other than the id, and the first that is not static. Take the steps in this order.

1. **Find the owner.** It is the module that already reads and writes the type. A type with no module of its own and no reason for one stays with the module of its family (the config entities of the IDM are in `IdmConfigOps.ts`). Write down the requests that the type makes today and the bytes of the files it writes today. A pull reads the type's own entity with the function of its owner and does not go through the export, so its requests are those of that read, and the bytes of its files may differ from today's only in the cases that [the record on file sets](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md) lists; say in the pull request which of them the files of the type meet.
2. **Write the four functions in the owner module,** each taking one options object that ends in `state`. `split<Type>` and `merge<Type>` are pure and are exported from the module, not put on the facade. For a type that has one object in one file, the engine does the work (`src/ops/internal/FileSetEngine.ts`): `splitSingleton` writes the file, `mergeSingleton` reads it back, and `mergeAndWriteSingleton` runs the push; a type passes in the path of its file, its id and whether the file keeps `_rev`. The id of such a type is a constant of the type, and `mergeSingleton` refuses a file that holds another id (the push then sends nothing, and its outcome is the path of the file): a file set comes from a reader that the library does not control, and an id such as `../managed/x` would be a request to another path. The comparison is exact, with no case folding, no trimming and no Unicode normalisation, and the refusal never repeats the id that the file holds, because that id can be the value of a placeholder. A type with a list of objects has no such constant: an id that it reads from the content of a file and puts into a URL needs an exact check of its own, which is decided in [the record on naming and results](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md) (see "Results, findings, progress and large collections" below): the type names the shape of its id and the engine checks it. The check never compares the id with the name of the file that held it, because a push never reads a file name ([a name that does not fit in a file name is shortened and ends with a checksum](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md)). A type whose object holds no `_id` (the cookie domains of Cloud have `{ domains: [] }`) passes `idKey: null`, and a file at the root of the set owns no folder; the shared suite has a row for each of these shapes (the cookie domains for the first, `shape-root-file` for the second), and the cookie domains go through the api of the Cloud environment, whose scope is not the one of the IDM. `pull<Type>` reads the type from the tenant through the function that reads it today (`readConfigEntity` for a config entity) with one request for one object, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. It returns a `PullResult`, the `VirtualFileSet` and the findings (none for a type with one object), and writes nothing. `push<Type>` merges, then writes through the import that exists today (the private `pushConfigEntity` for a config entity, which is private to `IdmConfigOps.ts`). A type that has no import function (the IDM authentication config is written with `updateConfigEntity`, the cookie domains with `updateCookieDomains`) calls `mergeAndWriteSingleton` itself, with the `write` that it needs. A type outside the IDM config entities writes its own functions around the engine's, in its own owner module, as the cookie domains do in `src/ops/cloud/EnvCookieDomainsOps.ts` (the shape of a file at the root of the set, which has no type yet, is shown by `shapeFunctions` in `ConfigTypeRegistry.singletons.unit.test.ts`), and the row of the shared suite says the scope that the api of the type checks. The pull gives the file set for whatever the tenant answers: an answer that is not an object is split as it is, as the command line always did. A type with a list of objects uses the list functions of the engine (`splitList`, `mergeList` and `mergeAndWriteList`, which check every id, and `assertBounded`; the toy type in `src/test/utils/ToyType.ts` shows them). The module imports no `fs`, prints nothing and wraps a failure in a `FrodoError` that keeps the cause.
3. **Write the descriptor** in the same module, as `<type>ConfigType` of type `ConfigTypeDescriptor`: `key` (the word the type goes by, in lower case), `scope`, `isStatic`, `deployments`, `exportOrder`, `importOrder`, `volume` (`bounded` unless the type can be larger than memory, in which case the engine refuses it), and `pull` and `push`, which are typed (`FileSetPull` and `FileSetPush` in `src/ops/OpsTypes.ts`, with the descriptor itself): a pull takes `{ state }` and gives a `PullResult`, a push takes `{ reader, state }` and gives `PushOutcome[]` (the type `FileSetPush` also lets a push take a `resultCallback`, which only the shipped `pushKbaConfig` does: a new push takes none). The order numbers are the place of the type in the lists of the command line, in tens: `exportOrder` in the Cloud list of the full pull (the KBA configuration is the 14th: 140), `importOrder` in the list of static types, which the full static pull and the full static push share (13th: 130). A type that is not static has no place in the second list: its `importOrder` is 1000 plus its `exportOrder`, which keeps it after the static types and the numbers unique (the internal roles have an `exportOrder` of 120 and an `importOrder` of 1120), and the number is internal to the library. A type that is exported inside another type's export (the config entities of the IDM) has no `export` and no `import` of its own.
4. **Add the descriptor to the list** `ConfigTypeRegistry` in `src/ops/ConfigTypeRegistry.ts`, in the order of a pull, and its owner module to the list of the owner modules in `ConfigTypeRegistry.unit.test.ts` if it is a new one. A module does not register itself.
5. **Write the golden folder** `src/test/golden/<key>/` by hand, from a captured entity with sample data only (made-up names, the sample host): `entity.json` is the entity as the tenant has it, with a `_rev`, a modified property, text that is not ASCII and a `${`; `files/` holds the files that the split must give, byte for byte; `owned-folders.json` lists the owned folders. The test compares them with `goldenDifferences`. A type with a list of objects has `entities.json` instead of `entity.json`, the list of the entities as the tenant answers with them (the golden folder of the locales shows it), and `files/` holds one file for each.
6. **Write the tests first,** and give each a negative proof (revert the production line, see the test fail, put the numbers in the pull request). A type with one object adds a row to the shared suite `src/ops/ConfigTypeRegistry.singletons.unit.test.ts` (its key, owner source, golden folder, path, owned folders, id, whether the object holds an id, the scope of its api, its four functions, whether its push takes a result callback (a new type's does not) and the requests of its pull and push), which gives it the tests that every such type has: the split against the golden folder, the refusals of the merge, the requests of the pull and of the push, the body of the push (the golden file with its placeholders filled), that a token of another scope sends nothing, the outcomes, and a push of a file that holds another id, or an id that is a placeholder, that sends nothing and shows no value. A type with a list of objects adds a row to the shared suite `src/ops/ConfigTypeRegistry.lists.unit.test.ts` in the same way (its key, folder, whether its files keep `_rev`, the ids that are and are not ids of the type, what the tenant answers to its read, the url and the body of its write, and its facade names), which gives it the tests that every such type has: the golden folder, the check of an id and the findings, the names and the order of the files, the merge, the pull, the push and the round trip of the texts that hold `${`. What is about the type alone goes in `<Module>.<type>FileSet.unit.test.ts` next to the module: the requests of the read and of the import that the type makes today, compared with a stub adapter (`src/test/utils/StubAdapter.ts`) and with its recorded runs; the bytes equal to what the command line writes today; the rules of its entity. The helpers of these tests are in `src/test/utils/FileSetTestKit.ts`.
7. **Put the two methods on the facade type of the module** with TSDoc (`@param`, `@returns`; no `{@link}` to a symbol that the module does not export; no command line option), add the delegates to the factory, and run `npm run build`: it regenerates `src/lib/Help.ts` (commit it) and the types. `git status` must be clean after a second build.
8. **Check for secrets.** A type whose entity can hold a secret (an encrypted value, a password) never writes it in the clear: [secrets are never exported in the clear](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md). Say in the golden entity and in the pull request what the file holds for it. A type whose entity holds a secret that the tenant may answer with in the clear (the connector servers and the IDM authentication configuration) writes no file for it: its split looks at the whole entity, at any depth, for a member named `key`, `secret`, `password`, `sharedKey` or `clientSecret` (in any case, with or without `_` and `-`), which has to be absent, a reference `&{name}` or an encrypted value in the closed shape that IDM writes (`{ "$crypto": { "type": ..., "value": { "data": ... } } }`, which is not looked into beyond that shape), and the connector servers also need their four lists to be lists of objects; a reference with a default is refused, except the stock text of ForgeOps, `&{rs.client.secret|password}`, in the IDM authentication configuration. The split reports the entity as refused, with no file and no owned folder, and the pull gives one `refused` finding that names the first place and counts the others, never holds a value, and writes the names that came from the tenant escaped and cut, so that no file, error, message or output shows a secret. Not covered: other names, other types, the push, and what an encrypted value holds.
9. **Say what MCP does with them.** The registry infers `export` for a pull (medium risk, not mutating, never in the read-only dispatch) and `import` for a push. Until the MCP server offers file sets, give each of the two ids an entry `{ excluded: true }` in `src/mcp/CapabilityMetadata.ts`, with the reason in a comment. A method name that has `secret`, `password`, `token`, `credential`, `serviceAccount`, `apiKey` or `privateKey` in it is classed `critical` by `inferRiskClass`, whatever the verb.
10. **Run the conformance test** `src/ops/ConfigTypeRegistry.types.unit.test.ts`, which walks the list: every key and order number is used once, every `pull` and `push` is on the facade exactly once and in `Help.ts`, and every type has a golden folder. The test next to it, `ConfigTypeRegistry.unit.test.ts`, fails for a `pull` or `push` function that no descriptor names.
11. **Check:** `npm run check`, `npx tsc --noEmit`, `npm run test:only -- src/ops/ConfigTypeRegistry src/ops/<Module> src/mcp/CapabilityRegistry`, and the whole suite once.
12. **Change the consumer in its own pull request,** after a prerelease of the library carries the new functions. The library pull request does not change a consumer, and a consumer that keeps its own copy of the type removes it in the pull request that calls the library. For the command line that is: delete the module of the type, make the two command bodies call the library through the adapters that write and read a file set, change the steps of the full pull and push, change the tests that name the module, add a fake-tenant test, and let the recordings replay. They replay unchanged only where the requests are unchanged: a request that the move changed (a pull that reads the entity where the command line exported it) needs a new recording, which a maintainer makes, and nobody edits a recording by hand.
13. **Say in the pull request** which tracking issues it is part of (`Part of`, never `Closes` on a tracking issue) and what you could not verify without a tenant.

**Results, findings, progress and large collections.** [The record on naming and results](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md) (proposed until the maintainer accepts it) decides how a new function reports. A function for a configuration type returns everything that its caller needs to decide an exit code, as data: a pull returns a `PullResult` (`{ fileSet, findings }`, where a `PullFinding` is a collision, a refused id, an unreadable entry or an entry that is not of the type, never silent), a push returns `PushOutcome[]`, and a new function takes no per-object result callback; the `resultCallback` of the heritage functions stays until they are moved, and the shipped `pushKbaConfig` and `mergeAndWriteList` keep passing their callbacks to the heritage import function, which the record lists as a known deviation. Progress goes only through the progress indicators (`createProgressIndicator`, `updateProgressIndicator` and `stopProgressIndicator`, which a consumer plugs in with `state.setCreateProgressHandler` and its siblings) and messages only through the print and debug handlers. Every pull returns a `PullResult`, with an empty list of findings for a type that has one object, so the first list type no longer decides how findings travel or how an id is checked. A collection that can be unbounded (managed objects, OAuth2 clients where dynamic registration is on, users, logs) is not a file-set type: it is read as an `AsyncIterable` of pages on the cookie paging of the API layer, a failed request throws out of the iteration with the last good cookie, a problem with one entry is a finding of its page, and a file-set type carries a `volume` (the type `Volume`) that makes the engine refuse an unbounded one. A push checks each id before it reaches a URL: the type names the shape of its id in `idPrefix` (a prefix plus one safe segment; empty, one safe segment; or `null`, an id that is never put into a URL), the engine checks a segment with `isRequestSegment`, and it refuses a second file with the same id and an `_id` whose raw text holds `${`. The engine functions for a list type are `splitList`, `mergeList` and `mergeAndWriteList`.

### A configuration type that is visited by realm

Some types have one list of objects in every realm, and some of them one list for each group of objects in a realm (the agent types): the trusted JWT issuers, the CIMD profiles, the software publishers and the agents are files `realms/<realm folder>/realm-config/agents/<agent type>/<name>.json`, where the folder of the root realm is `root`. Such a type has `scope: 'realm'` in its descriptor, is not static, and takes the list functions of the engine (`src/ops/internal/FileSetEngine.ts`) in their form for realms: `splitRealmList` (pure: what the tenant answered for each realm, as `RealmAnswer`s, into a `PullResult`), `readAndSplitRealmList` (the pull: it reads each realm that is visited with the state set to it, and splits), `mergeRealmList` and `mergeAndWriteRealmList` (the push). The first type that was written this way is the CIMD profiles in `src/ops/OAuth2CIMDProfileOps.ts`; copy it and change what differs. The steps, besides those of the previous section:

1. **Name the folder.** The type gives the engine a `RealmSpecOf`: the folder of a list in a realm (`agentFolderOf(realmFolder, agentType)`), what an id looks like (`idPrefix: ''`: one name, which also keeps `..`, `a/b` and `${` out of a request), and how a file is named after its id (`nameOf`: `encodedName` for the types whose files were always written with `%XX` for the characters of a path, the colon included, and the default for the others). A type with a folder for each group of objects in a realm passes `groupsOf` to the push (the folders below `agents`) and reads each kind with its own `group`.
2. **Write the read of a realm.** It gives a `RealmRead`: `{ offered: false }` for a realm that does not offer the type (a finding of the kind `notice`), or the `lists` of the realm, each with the objects and the objects that it was asked for and could not give (`failed`, each `unreadable` or `refused`; the message states the reason and never holds the id). An id that is not one name is never sent in a request: `refusalOfListId` gives the finding for it before any read. The objects are in the plain shape (`plainObjects`): a property that is set is its value, and one that is unset, inherited or `null` is left out.
3. **Keep the three options and the order of the facade parameters.** `realm` (one realm, or every realm of the deployment), `select` (the ids to read, for each realm; for the agents, for each realm and agent type. A type whose read can name an object by its id reads exactly the ids named and sends no list (the trusted JWT issuers, the agents, the AI agents); a type whose read is a list lists and keeps the ones that were named (the CIMD profiles). A realm that the selection does not name is not read, and a pull that was given a selection owns no folder: a partial read cannot say what the tenant no longer has) and `overrides` (`RealmOverrides`: for each realm, entries with an id and the values to merge into the object, matched ignoring case). The facade method takes them as positional parameters (`pullCimdProfilesConfig(realm?, select?, overrides?)`, `pushCimdProfilesConfig(reader, realm?)`), not as one object: the generator of the help reads a method whose first line holds no `{`.
4. **Ids of findings and outcomes name the realm.** The id of a finding or an outcome of an object is `<realm folder>/<id>`, and `<realm folder>` for the realm itself (`root` for the root realm). A realm that cannot be read is a finding of the kind `unreadable` and leaves no owned folder, so that a caller that cleans owned folders removes nothing for it; a realm that does not offer the type, an entry of the overrides that matched no object, a key set that was not written and the root realm of a Cloud deployment (it has no configuration of these types, and no request is sent for it) are findings of the kind `notice`, which does not fail a run. The push says the same for a realm that does not offer the type with one outcome for the realm that has `skipped` (a text) and no `error`: nothing was sent for its files and nothing failed, so a caller can tell skipped from pushed and the exit code of a run does not change. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), and a realm whose name no folder can have (a part of more than 255 bytes) is a `refused` finding: a realm folder is not cut, because a push takes the realm back from the name of the folder.
5. **Use the two steps of the engine where the type needs them.** `afterOverrides` runs on the data of an object after the overrides are merged in and before the file is written, and says what it did (each sentence is a `notice`): the replacement of a key set that holds private or symmetric key material by `${<ID>_JWKSET}` runs there, so that a key set that an override put in is replaced too (`redactKeySetsAfterOverrides` in `src/ops/internal/AgentKeySets.ts`). `fillValuesOf` runs on the text of a file before its placeholders are filled and gives the value for the names that stand for more than a plain value: a name that stands for a whole key set is filled with the key set as it is, with its quotes escaped (`keySetFillValues`). A type that needs neither leaves them out, and its files are what they were. A push has a third, `beforeWrites`: it runs once for each realm that offers the type and has a file that can be used, with the state set to the realm, after the question about the type and before the first write, with the objects of those files, so that a type that needs something of all the files of a realm (the ids of the names that its files use) asks for it once for the realm and not once for each file; what it throws is not an outcome, and the writes go on.
6. **A push never sends what the tenant keeps for an object** (`withoutOperationalAttributes`), and refuses a file whose `_type` is not the type of its folder before any request, and one whose `_type` is not an object (`declaredAgentType`): the file set comes from a reader that the library does not control, and the agent import that handles every agent type routes by `_type`. Two files of one folder whose ids differ only in case are one object on the server: the engine fails the later one (in the order of the paths) with an error that names the path of the earlier. The error of a write that the tenant refused is given back without the request that failed (`withoutRequest`), because the body of a request can hold a key set. One object has one writer: the agent types that another type of the registry pulls are never listed, read or written by the `agents` type (`AGENT_TYPES_OUTSIDE_AGENTS_CONFIG` in `src/ops/AgentOps.ts`: the agent types that the type `agents` leaves alone because another type or module has them), and `src/ops/AgentOps.fileSetOwners.unit.test.ts` walks the agent types that the recordings list and requires each to have exactly one owner.
7. **A type that is two objects that the library joins** (the AI agents: an object of Access Management, and on Cloud and ForgeOps an identity of IDM with its owners and privileges) writes both from one file, and writes a reference to data of a tenant by name, so that the file makes sense on another tenant: a user by its `userName`, an application by its name. The push finds the ids of the names with one request for each kind for the realm (`resolveUserIdsByName`, `resolveApplicationIdsByName`); a name that has no match or several fails that link and no other, and nothing is guessed. Every id in such a file that goes into a path or a reference (the id of a privilege, of a group, of the identity, and an id that a name was found to stand for) has to be one name (`isRequestSegment`, no `${`): a file that holds another is refused whole before its first request, with an error that names the part and never holds the value, because the file set comes from a reader that the library does not control. A file whose second half is malformed (not an object, a privilege twice) is refused whole too. The identity that is linked is the one that the tenant answered for the write, never the one that the file names. A thing that the file does not name is never removed.
8. **Test it** with a row in the shared suite `src/ops/ConfigTypeRegistry.realmLists.unit.test.ts` (the golden folder, the realms, the root realm, a realm that fails, a token of another scope, hostile realms and ids, the overrides, the selection, the key sets, the order of a push, the texts that hold `${`) and a golden folder `src/test/golden/<key>/` whose `entities.json` is the answer of the tenant for each realm (for the agents, for each realm and agent type), whose `files/` holds the files under their paths, and whose `owned-folders.json` lists the owned folders. What is about the type alone goes in `<Module>.<type>FileSet.unit.test.ts`: the requests that it makes, which are the requests of the command line before the move.

### Decision records

Lasting decisions are written down in [decisions/](decisions/README.md) (decisions that span frodo-lib and frodo-cli are core records, the same files in both repositories, in [decisions/core/](decisions/core/)). Accepted records are binding until a newer record supersedes them, so read the ones near your change, and when your pull request changes a decided behaviour, add a record or supersede one in the same pull request. `npm test` checks the records' front matter, sections and index. The folder is `decisions/` and not `docs/decisions/` because `docs/` here is regenerated typedoc output.

### Working with coding agents

`AGENTS.md` at the repository root and the files in `.github/instructions/` give coding agents (GitHub Copilot and others) the short version of this guide: the build and test commands, the hard rules, and checklists that load when a matching file is edited. They link back here for the detail, so keep this guide current and treat those files as an index into it. When a rule changes, change it here first and then in the instruction file that points at it.

`AGENTS.md` opens with the five laws that get broken most, each with its reason and the check that catches it, and stays short; what matters for part of the code goes into a file of `.github/instructions/`. Claude Code does not read that folder: it reads `.claude/rules/`, which is generated from it ([core 0026](decisions/core/0026-agent-guidance-has-one-source-and-per-tool-copies-are-generated-from-it.md)). After you change an instruction file, run `npm run generate-claude-rules` and commit the result; never edit a file of `.claude/rules/` by hand. `npm run generate-claude-rules -- --check` lists what differs, and `src/claudeRules.test.ts` fails for it. To see which instruction files a Claude Code session loaded at launch, run `/context all` and read the memory files; to see which rules it has loaded since, ask the session. A source in a subfolder of `.github/instructions/` keeps its path in `.claude/rules/`.

Step-by-step procedures (build the library, record tests, write a decision record, review an agent's pull request, change the CI pipeline, release the library) are skills in [.claude/skills/](.claude/skills), which Claude Code and the GitHub Copilot cloud agent load on demand. They link the rules above and never restate them.
