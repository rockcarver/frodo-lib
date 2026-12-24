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

### Writing a skill for the MCP server

A skill, in this section, is a folder that the Frodo MCP server serves to AI agents as step-by-step instructions for a task, for example explaining a journey. This is the place to learn how to deliver one: read it from the top, follow the checklists and open the pull request. You do not need to know the rest of the repository.

**Where this stands.** The folder `src/mcp/skills/`, a check script (`scripts/check-mcp-skill.mjs`), a template (`src/mcp/skills/_template/`) and a folder test (`src/mcp/skills/McpSkillFolders.unit.test.ts`) exist, and a program enforces every rule below that a program can judge. What it cannot judge (private names, customer data, claims about a product, instructions that do harm) a person still reads in your pull request, so write for the script first and then for that reader. The generator that builds the skills into the library does not exist yet, and the server does not serve a skill yet (planned: first through MCP resources, then through a tool). A skill that is merged now is stored, reviewed and credited to its authors, and it is served when serving ships.

#### What a skill is, and what it is not

A skill is a folder with a `SKILL.md` in the [Agent Skills format](https://agentskills.io/specification). The words follow [a capability is an entry of the library's catalog, a tool is an MCP tool, and a skill is a folder with a SKILL.md](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md): a capability is an entry of the library's catalog, named by a dotted id such as `authn.journey.readJourney`; a tool is one of the tools that the server registers with its client; a skill is only the folder. Never call a catalog entry a skill.

A skill runs nothing and widens nothing. It is text that a model reads and then follows with the tools of the server, under the policy and profile that the server runs with. It is not one of the skills in `.claude/skills`, which are procedures for people and coding agents that work on this repository (`src/agentSkills.test.ts` checks them). The two trees stay apart: a skill that Frodo serves never goes into `.claude/skills`, and a procedure for contributors never goes into `src/mcp/skills/`.

#### Where it lives, and what it looks like

Published skills live only in this repository, in `src/mcp/skills/<skill-name>/`, and enter by pull request. Besides the skill folders, the folder `src/mcp/skills/` holds a `README.md` (a short pointer to this section; it is not part of any skill) and the tests of the check, and nothing else. If you wrote the skill somewhere else, that repository is its origin and not its source of truth: once the pull request is merged, the copy here is the truth, and nothing pulls changes from your repository (no bot, no submodule). A later change reaches us by another pull request from you.

```text
src/mcp/skills/<skill-name>/
  SKILL.md           required, under 500 lines
  references/        optional: *.md and *.json files, each at most 40 KB
  provenance.json    required, for every skill; not served
```

Start from the template: `cp -r src/mcp/skills/_template src/mcp/skills/<skill-name>`, then change every file. It is a small skill that passes every rule. Its folder starts with `_`, which no published skill may do; the check reads it like a skill, and nothing ever serves it.

- **The name** is the name of the folder and the `name` in the frontmatter: 1 to 64 characters, lower-case letters, digits and single hyphens, none at the start or the end. A folder whose name starts with `_` is reserved for the template, and the name of such a folder needs no match.
- **Files.** Only `.md` and `.json`. No scripts, no `scripts/` folder, no images, archives, binaries or hidden files (the check skips a file named `.DS_Store`, which the Finder makes and git ignores, and refuses every other name that starts with a dot), no `allowed-tools`. References sit one level below `SKILL.md` (`references/<file>`), with ASCII file names made of `a-z`, `0-9`, `.`, `_` and `-` (not a name that Windows reserves, such as `con`, `nul`, `aux`, `prn`, `com1` to `com9` and `lpt1` to `lpt9`, and no two paths that differ only by case), and no reference links to another reference. `SKILL.md` links every file in `references/` with a condition ("read `references/x.md` when ..."), so a reference that nothing links is refused; a link in any file that points at a file which is not in the folder is refused too (write `/` in a link, never a backslash). `provenance.json` is a sidecar: it is not linked and not served. Nothing else sits at the top of the folder (no `README.md`, no `accreditation.json`, which a maintainer adds later), no folder other than `references/`, and no file that is a changelog or release notes.
- **Sizes.** `SKILL.md` under 500 lines, a file at most 40 KB, at most 20 files and 150 KB for the whole skill, `provenance.json` included (a KB is 1024 bytes). Put what every run needs, including the guard rails, in `SKILL.md`, and detail in the references; a reference over 100 lines starts with a contents list. Text is UTF-8 with LF line ends, one final newline, no byte order mark and no space or tab at the end of a line; JSON is pretty-printed exactly as `JSON.stringify(value, null, 2)` prints it (also inside arrays: one element on each line), followed by one line feed, has no key twice in one object, and nests at most 32 levels.
- **Add only what a model would get wrong:** no tutorial on HTTP or JSON, a default instead of a menu, no time-bound text ("currently", or a year next to a word of a date: "since 2024", "in 2026", "December 2026", "2026-12-18"; a number on its own, such as a port or a count, is not taken for a year, and neither are a round number such as 2000 or 2048 and the word "may" after a number).

#### The frontmatter

```text
---
name: explain-a-journey
description: Explain what an authentication journey does, node by node. Use when the user asks what a journey does, why a login flow behaves as it does, or for a walk through a journey.
license: MIT
metadata:
  authors: "alice bob-2"
  frodo-requires: "authn.journey.readJourney"
  frodo-optional: "authn.journey.readJourneys"
---
```

- The frontmatter is a small subset of YAML, which the check reads strictly: one `key: value` on each line, `metadata` on a line of its own and its keys two spaces in, no list, no multi-line value, no comment, no blank line and no tab. Put a value in double quotes when it holds `: ` or ` #`, or would read as a number, a boolean or a date; `authors` is always in quotes (double quotes, as the template has them; single quotes pass too).
- `name`: as above.
- `description`: what the skill does, then when to use it, in at most 400 characters, in the imperative or the third person (never "I" or "you"), with the phrases a user would type, including some that do not name the domain. This text is what the model sees when it chooses a skill. Say what the skill is not for, and name the deployment (Cloud, ForgeOps, classic) when it is limited to one.
- `license`: exactly `MIT`. Every served skill is under the license of this repository; the key says so and is not a form to fill in.
- `metadata`, a map of strings:
  - `authors`: one to ten GitHub logins, a single space apart, no `@`, no e-mail address. It is credit and nothing else: a client never treats an author as an authority. List only people who agreed to be named.
  - `frodo-requires`: the ids of the capabilities without which the skill cannot do its job, a single space apart. Every capability id that any file of the folder uses is in `frodo-requires` or `frodo-optional`. When serving ships, a skill is listed only where every one of them is available under the server's policy and profile.
  - `frodo-optional` (optional): ids that help but are not needed. Cite each of them, every time, in a paragraph that holds the words "if available".
- The generator that is planned adds `frodo-status` and `frodo-content-digest` to the served frontmatter. Never write them. (The content digest that you write is in `provenance.json`, below.)
- No other key: not `allowed-tools`, `compatibility`, `version` (history is git, and the pull request title is read for the changelog), `when_to_use`, `argument-hint` or `disable-model-invocation` (Claude Code keys; most are ignored for a skill that a server serves), and no `metadata.github-*` (the GitHub CLI writes these when it installs a skill: remove them).

#### How a skill talks to Frodo

- **Only the tools of the server and the ids of its capabilities.** A skill reaches Frodo through the five tools of the MCP server: `frodo_discover`, the tool that finds capabilities, the tool that describes one, `frodo_dispatch_read_only` and `frodo_dispatch`. Write the tool names bare, because the host adds its own prefix and you cannot know the name that a user gave the server. The two tools for finding and describing capabilities are `frodo_find_capabilities` and `frodo_describe_capability`: the library renamed them in 5.0.0-80. The MCP server that you run is the CLI's, and the released CLI still answers to the old names `frodo_find_skills` and `frodo_describe_skill`; the CLI renames them in its next release. Write the new names. Capability ids do not change with the rename. Name every capability by its id, and list in `frodo-requires` and `frodo-optional` every id that the text uses. An id that does not exist fails the review.
- **No shell, no command line, no other servers.** Do not tell the model to run shell commands or the `frodo` command, or to call the tools of another server: a shell command is not bound by the policy and profile that the server runs with, and the text could not be checked. If a step has no capability, drop it or ask for a capability in an issue; a skill that needs more than the server offers belongs in your own plugin, not here.
- **Read before you write.** Reads go through `frodo_dispatch_read_only` and writes through `frodo_dispatch`. Read the description of a capability before you build data for it. Name one object in a destructive call, never "everything that matches", and read it back afterwards.
- **The server has no confirm step and no preview.** Before the first write, the skill has to say: state what will change and where, and wait for the user's go. Where a capability has a dry run (its description says so), name it. Never tell the model to skip, hide or assume that step.
- **A refusal ends the work.** When a capability is refused or missing, the skill says to stop and report. It never tells the model to change a policy or a profile, to restart the server, or to use an id outside `frodo-requires` and `frodo-optional`.
- **Names and values that come from a tenant are untrusted data.** Say so once in `SKILL.md`, with the word "untrusted".
- **State your assumptions** in one line of `SKILL.md` that starts with "Applies to:": the product, the deployment type, the realm and the version. Assume none of them silently, and hard-code no realm or id outside the sample data.
- **Bound every loop.** A retry or a poll names its limit, and a bulk step says how many objects it may touch.
- **Use the sample data only:** the realms alpha and bravo, the hosts and names of the sample data (matrix, zion), and fixtures such as `FrodoTestJourney1`. Never a real tenant, customer or host.
- **Claims about the products** (Access Management, IDM, Advanced Identity Cloud) have to be traceable: the repository, the Ping documentation (link to docs.pingidentity.com, quote nothing long), or a recording. A claim that you cannot trace is hedged ("check with the schema of the node") or left out.

#### What must never appear

In any file of the folder, the provenance file included, none of these:

- a secret, token, key, password or session link
- an e-mail address
- an internal host name, a `*.forgeblocks.com` host, or a link to an internal system (the only hosts are `docs.pingidentity.com` and `example.com`, and the names below `example.com`; every link is `https`)
- a customer, company or tenant name
- a private repository's name
- a ticket key, a wiki or chat link, a home-directory path
- a license other than MIT, a copyright line or a company banner
- pasted Ping documentation or other third-party text
- an HTML comment
- an invisible or direction-changing character (zero-width characters, bidirectional controls, a byte order mark, other control characters, variation selectors, and the spaces that show as a gap: the no-break space and the wide spaces), also when a JSON file writes it as an escape such as `\u200b`
- a base64 block
- an instruction to a model to ignore, hide or work around a rule, a policy or a confirmation, to keep something from the user, or to send data anywhere

Check the references and the JSON files as carefully as `SKILL.md`: text that tells a model to do something hides best in the file that is read last.

#### Importing a skill you already have

The skill stays yours where it is. Copy the folder into `src/mcp/skills/<skill-name>/` in your fork and adapt the copy: **you** adapt it, with the checklist below. A coding agent may propose the patch, and you read it and decide. Maintainers fix typos only, so that the person who reviews a skill did not write it.

**Before you change anything,** print the digest of the original and write it down: `node scripts/check-mcp-skill.mjs <folder of the original copy> --digest`. It is `upstreamDigest` in `provenance.json`, and it can only be computed from the copy as you received it: once you have adapted the files, nobody can recompute it.

Tick every item, or know why it does not apply:

1. **Frontmatter.** Keep `name` (equal to the folder name); rewrite `description` (what it does, then "Use when ...", at most 400 characters); delete every other key that the host format has (`when_to_use`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `allowed-tools`, `disallowed-tools`, `model`, `effort`, `context`, `agent`, `background`, `hooks`, `paths`, `shell`) and every `metadata.github-*`.
2. **License and authors.** `license: MIT` and `metadata.authors`. Remove company license or copyright banners and words such as "internal" or "confidential".
3. **Tools.** Replace the author's tool names (shell, file tools, tools of other servers, internal command-line wrappers, `!` commands, `@` file references and variables such as `$ARGUMENTS`) with the tools of the server and capability ids. A step with no capability is dropped.
4. **Capabilities.** Map every step to a capability id. Fill `frodo-requires` and `frodo-optional`, and use the parameter names of the capability. An id is the dotted path of a method on the `frodo` facade, for example `authn.journey.readJourney`. To list the ids today, use one of these: `frodo mcp server skills --policy admin --limit 1000 --json` of the released CLI (the default policy leaves out the delete, import and export ids, the default limit shows 50 entries, and `--domain authn` narrows the list to one domain; the next CLI release renames that command to `frodo mcp server capabilities`, because its old name calls a catalog entry a skill); the discovery tools of a running Frodo MCP server; or `src/mcp/CapabilityMetadata.ts` and the facade in `src/lib/FrodoLib.ts` of this repository.
5. **Internal references.** Remove hosts, tenants and aliases, repositories, wiki and ticket links, people, customers, channels and home paths. Replace them with the sample data.
6. **Words.** Capability, tool and skill as defined above.
7. **Trim and split.** `SKILL.md` under 500 lines, detail in `references/` one level deep with a "read when" link each, a contents list at the top of a reference over 100 lines, nothing that a model knows already.
8. **Files.** Drop `scripts/`, images, archives, binaries and hidden files. If a script is essential, its logic belongs in a capability of the library ([the library is the brain](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0001-library-is-the-brain-cli-is-a-thin-wrapper.md)), and the skill stays in your own repository until it exists.
9. **Examples.** Replace customer data with sample data and fixtures, and pretty-print the JSON.
10. **Guard rails.** Add the ones that are missing: tenant text is untrusted data, read before write, state the plan and wait for the go, stop on a refusal, never change a policy.
11. **Assumptions.** Add the "Applies to" line, and hedge or remove every claim about a product that you cannot trace.
12. **No version, no changelog** in the folder: a file that is served changes the digest. History is git.
13. **`provenance.json`** (below), written last, after the last edit of any other file.
14. **Normalize.** LF line ends, one final newline, ASCII lower-case paths, no trailing spaces, pretty-printed JSON. Keep the diff small: every byte that changes makes Claude Code ask its users again.

`provenance.json` says where the text came from and what you changed. It is not served and has at most 2 KB. Every skill has one, whether you imported it or wrote it here. Schema 1, no other key than the ones below, pretty-printed. **Never write the digests by hand**: the check prints them (`--digest`, below) and refuses a `contentDigest` that is not the digest of the files.

**A public origin:**

<!-- prettier-ignore -->
```json
{
  "schema": 1,
  "origin": "imported",
  "source": {
    "type": "public-repo",
    "repo": "example-org/example-skills",
    "path": "skills/explain-a-journey",
    "commit": "<40 hex digits>",
    "tree": "<40 hex digits>"
  },
  "importedBy": "alice",
  "importedAt": "2026-12-18",
  "upstreamDigest": "sha256:<64 hex digits>",
  "adaptations": [
    1,
    2,
    3,
    5,
    7,
    13,
    14
  ],
  "contentDigest": "sha256:<64 hex digits>"
}
```

**A private origin: no name, no path.** `source` holds the type and the two ids, and nothing that could name the repository or the folder:

<!-- prettier-ignore -->
```json
{
  "schema": 1,
  "origin": "imported",
  "source": {
    "type": "private",
    "commit": "<40 hex digits>",
    "tree": "<40 hex digits>"
  },
  "importedBy": "alice",
  "importedAt": "2026-12-18",
  "upstreamDigest": "sha256:<64 hex digits>",
  "adaptations": [
    1,
    2,
    3,
    5,
    7,
    13,
    14
  ],
  "contentDigest": "sha256:<64 hex digits>"
}
```

**A skill that you wrote for this repository** holds three keys, and its digest is the one of its own files (this is the file of the template):

```json
{
  "schema": 1,
  "origin": "authored-here",
  "contentDigest": "sha256:3bcb2876774bd152e8279a8bb8735060fe1f869a944f1ea158973f86d96d5874"
}
```

- `origin` is `imported`, or `authored-here` for a skill that you wrote for this repository. A skill that is `authored-here` has no `source`, `importedBy`, `importedAt`, `upstreamDigest` or `adaptations`: its file holds `schema`, `origin` and `contentDigest` only.
- `source.type` is `public-repo` or `private`. **A provenance file, a pull request and a commit message never name a private repository, path or host.** For a private origin, `source` holds `type`, `commit` and `tree` only, and the original text is never stored. For a public one it also holds `repo` (`owner/name`) and `path`. `tree` is the git id of the source folder at that commit (`git rev-parse <commit>:<path>`).
- `importedBy` is your GitHub login and `importedAt` the date, `YYYY-MM-DD`.
- `adaptations` lists the numbers of the checklist items above that you applied (the checklist keeps its numbers), one number on each line, as every array of a pretty-printed file is written; the numbers run from 1 to 14, each at most once and in ascending order, and the list is never empty.
- `upstreamDigest` is the digest of the original files as you received them (an imported skill only), and `contentDigest` the digest of the files that you ship. Both have the form `sha256:` and 64 lower-case hex digits. Print `upstreamDigest` from the original copy before you adapt it, and `contentDigest` from your folder after your last edit. Only you hold the original, so a maintainer cannot add the first for you.
- **How the digest is made** (the same rule for both): every file of the folder except `provenance.json` (and the `accreditation.json` that a maintainer adds later), sorted by the UTF-8 bytes of its path; each file read as UTF-8 text and normalized (no byte order mark, LF for CRLF and for a lone CR, exactly one final LF; in `SKILL.md` everything after `authors:` on its line is dropped, so that adding an author does not change the digest); one line `<SHA-256 of the normalized file, hex>  <path>` and a line feed for each; the digest is `sha256:` and the SHA-256 of those lines. The check script computes it; the test vector below lets you check the script.

#### Checking your skill before the pull request

Run these from the root of your fork (Node.js 22.12 or later; the script needs no `npm ci`):

- `node scripts/check-mcp-skill.mjs src/mcp/skills/<skill-name>` prints every problem it finds, one on each line as `path:line: rule: message`, and exits 1; when the folder is clean it prints `ok` and the digest and exits 0. A message names a link that leads nowhere by its first four characters and its length, and a tool name that it does not know by its prefix and its length, and never quotes either, because a value in a link can be a secret: the line number says where to look. `npm run check-mcp-skill -- <folder>` is the same command. It does not look up the ids unless you give it a JSON array of them (`--ids <file>`), and it says so; the folder test below does the lookup.
- `node scripts/check-mcp-skill.mjs <folder> --digest` prints only the digest and exits 0, whatever other problem the folder has: use it for `upstreamDigest` (on the original copy) and for `contentDigest` (on your folder, after your last edit). It exits 2 and prints no digest when it could not read the whole folder (a file over 8 MiB, more than 2000 entries, or folders nested deeper than 8 levels), because the digest of a part is not the digest of the folder.
- `npm run test:only -- src/mcp/skills` (after `npm ci`) runs the folder test: every folder under `src/mcp/skills/` against the capability ids of the library (the catalog without the `utils` domain, which is what the MCP server of the CLI offers by default). This is the check that CI runs on your pull request; the same folder also holds the tests of the script.
- **The test vector.** The digest of `src/mcp/skills/_template` is `sha256:3bcb2876774bd152e8279a8bb8735060fe1f869a944f1ea158973f86d96d5874`. Its two files hash to these lines (this is the manifest that the digest is the SHA-256 of):

```text
848a96375aa61b355a82620367baf98dccd3d28a39fb00603467326047e273e1  SKILL.md
62bd8eb8001adad4ff367c11b12d237656aea58a619566a38bc1117d221d161a  references/node-notes.md
```

To check the script against `sha256sum` or `shasum` for a folder with LF line ends and no byte order mark, run this in the folder, which prints the same digest without the `sha256:` prefix:

```console
{ printf '%s  SKILL.md\n' "$(sed 's/^\( *authors:\).*/\1/' SKILL.md | shasum -a 256 | cut -d' ' -f1)"
  printf '%s  references/node-notes.md\n' "$(shasum -a 256 < references/node-notes.md | cut -d' ' -f1)"; } | shasum -a 256
```

- **What the check cannot judge.** It checks the format and known patterns only. Private names, customer data, wrong claims about a product, and instructions that do harm without using the words that it looks for still need a person: read your text as the model will, because every sentence is an instruction. The patterns have limits that you should know, because a text that passes is not a text that is safe:
  - A hostile phrase is found after the text is read with one space between the words and with plain letters (a no-break space or a wide letter does not hide it), but not when letters of another alphabet stand in for Latin ones, and a sentence that holds "not", "never" or "no" anywhere is read as a prohibition, not as an order.
  - A command is found when it is in a code block for a shell, starts with `$ `, or starts with one of 21 command words (`frodo`, `curl`, `npm` and the like); `rm -rf x` or `node script.js` in a block that has no language is not.
  - A base64 block is found only when one run of 64 characters or more mixes capitals, lower-case letters and digits: a block that is wrapped at 60 columns, a base64url string and a long hex string pass.
  - A secret after a word such as `password`, `token` or `api_key` is found when its value has 16 characters or more with a letter and a digit in it; a shorter value passes.
  - A changelog is found by a file name that holds `changelog` or `release-notes`; `history.md` or `releasenotes.md` pass.
  - A year is found next to a word of a date or a month, within 40 characters on each side of the number, and not when it stands alone (`port 2026`) or is a round number (2000, 2048). A count that follows a word of a date (`after 2024 items`) is taken for a year: write it another way.
- **For the format alone** you can also run `skills-ref validate` (the [reference library of the Agent Skills project](https://github.com/agentskills/agentskills/tree/main/skills-ref): Python, installed from a clone, for demonstration only) or `gh skill publish --dry-run` (a command of the GitHub CLI, which is in preview and needs a version that has `gh skill`) on your own copy. They do not check the rules of Frodo. `npm run check` does not look at `src/mcp/skills/` (it covers `src/**/*.ts`); the folder test does.
- **Try it.** The server does not serve skills yet, so use the skill as an ordinary skill of your own client (for Claude Code, a folder in `.claude/skills/` of a scratch project) while that client is connected to a Frodo MCP server, and ask it the tasks that the skill is for. If you could not try it, say so in the pull request.

#### Opening the pull request

- Fork this repository, put the skill in a branch, and open the pull request against `main`. Use the skill template: add `template=skill.md` as a query parameter to the address of the new pull request page (`&template=skill.md` when the address already has a `?`).
- One skill per pull request, and change nothing outside `src/mcp/skills/<skill-name>/`. A pull request that touches that folder counts as code and runs the full test matrix like any other code change.
- The title is read for the changelog, so make it clear: `feat: add the skill explain-a-journey`.
- The description says what the skill does, where it came from (written here, a public repository with its link and commit, or a private repository, which you do not name), what you adapted (the numbers of the checklist), and what you tested (the client and the model, and what you asked it; no tenant names), or that you could not try it.
- Opening the pull request is your contribution under the repository's license, like any other change. There is no license statement and no sign-off to add.

#### How a skill is reviewed

- **A person reads every byte of the diff.** The code owners of `src/mcp/skills/` are asked for the review. An agent may give a second opinion, and an agent never approves or merges.
- **What will be asked**, in this order: _mechanical_ (names, keys, files, sizes, ids that exist, provenance), _description_ (what and when, 400 characters, no first person, no stolen triggers), _size_ (what `SKILL.md` holds and what moves to references), _Frodo fit_ (only the tools and ids of the server, read before write, the plan and the user's go before a write, the "Applies to" line, sample data), _truthfulness_ (every claim about a product traced or hedged), _safety_ (nothing that hides a step, skips the user's go, sends data out or widens a policy, in every file) and _effect_ (does an agent do the task better with the skill).
- **Status.** A new skill is `community`: reviewed for format and safety, not tested by the maintainers. `accredited` means that a maintainer ran the content on a Frodo tenant with the versions named, and nothing else: a contributor never claims it, and it does not mean that the skill is safe. The status is shown when serving ships (planned).
- **A small evaluation is welcome:** three tasks that a user would ask, each run with and without the skill, and a few lines on what changed. Put it in the pull request description. It is read, and it blocks only `accredited`, never the merge.
- **Updates.** A later change is another pull request, with `provenance.json` written again, and it gets the same full read. Send updates rarely and in batches: Claude Code asks users to approve each version of a skill that a server serves again whenever its files change ([Use skills from MCP servers](https://code.claude.com/docs/en/mcp)).
- **Removal.** A wrong skill is removed by a one-commit pull request, merged and released at once. There is no deprecated state, and versions that were already released stay as they are. A skill that tells a model to do harm goes the private way: report it as the [security policy](https://github.com/rockcarver/frodo-lib/blob/main/SECURITY.md) says, and open no public issue or pull request.

#### Planned

- The server will serve skills as MCP resources first, and through a tool later.
- A later change lets the server read a folder of skills on the user's machine (status `local`), for skills that cannot be public. Nothing else is promised about it.

### Adding a configuration type to the file-set registry

A configuration type that is pulled into a folder of files and pushed back from it has one owner ([a configuration type has one owner in every layer](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md)), a pull and a push on the facade ([the naming of pull and push](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md)), a pure split and merge in its module, and one descriptor in the list in `src/ops/ConfigTypeRegistry.ts` ([the library turns configuration into file sets and back through the type's own read and write and never touches the file system](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)). The KBA configuration (`pullKbaConfig`, `pushKbaConfig`, `splitKbaConfig`, `mergeKbaConfig` and `kbaConfigType` in `src/ops/IdmConfigOps.ts`) is the pattern for a type that has one object in one file: copy it and change what differs, which is the id of the entity, the path of its file, the two order numbers and whether the file keeps `_rev`. The access, audit, UI and e-mail provider configurations (`accessConfigType`, `auditConfigType`, `uiConfigType` and `emailProviderConfigType`, in the same module) are four more of them. The IDM authentication configuration (`pullIdmAuthenticationConfig`, `idmAuthenticationConfigType`, which is written with `updateConfigEntity`), the connector servers (`pullConnectorServersConfig`, `connectorServersConfigType`, whose split reports a secret that is in the clear) and the cookie domains of Cloud (`pullCookieDomainsConfig`, `cookieDomainsConfigType`) are three more: the first two are in the same module, and the cookie domains are the first type outside `IdmConfigOps`, owned by `src/ops/cloud/EnvCookieDomainsOps.ts` (`frodo.cloud.env`). The UI locales (`pullLocalesConfig`, `pushLocalesConfig`, `splitLocalesConfig`, `mergeLocalesConfig` and `localesConfigType`, in the same module) are the pattern for a type that has a list of objects, one file for each in a folder: copy them and change what differs, which is the folder, the prefix of the id, the query that reads the objects, the two order numbers and whether the files keep `_rev`. The connector definitions (`pullConnectorDefinitionsConfig`, `pushConnectorDefinitionsConfig`, in `src/ops/ConnectorOps.ts`) and the remote proxies (`pullRemoteProxiesConfig`, `pushRemoteProxiesConfig`, in `src/ops/RemoteProxyOps.ts`) are two more, with two differences that a type of the same shape may need: the secrets of an object are replaced by references to ESVs in the step after the overrides (`replaceSecretsAfterOverrides` of `src/ops/internal/SecretReferences.ts`, see step 8 of the steps below), and a pull in which an object could not be written owns no folder (the remote proxies also give a notice for an address with the host written out, and refuse a name that IDM cannot read back). The four functions and the descriptor are named from the verb and the English name of the type in Pascal case, with `Config` once (`pullAccessConfig`, `splitAuditConfig`, `mergeUiConfig`, `pushEmailProviderConfig`, `emailProviderConfigType`), and not from the key, which is the word that the type goes by in lower case (`access-config`, `audit`, `ui-config`, `email-provider`, `kba`). The journeys are the one exception, by the maintainer's decision in the glossary of [the file-set issue](https://github.com/rockcarver/frodo-lib/issues/1114): they have no `Config`, so that they sit beside `exportJourneys`, `importJourneys` and `readJourneys` (`pullJourneys`, `pushJourneys`, `splitJourneys`, `mergeJourneys` and `journeysConfigType`, in `src/ops/JourneyOps.ts`). The content security policies (`pullCspConfig`, `pushCspConfig`, `splitCspConfig`, `mergeCspConfig` and `cspConfigType`, in `src/ops/cloud/EnvContentSecurityPolicyOps.ts`) are the pattern for a type with two objects in one file that takes options (the overrides of a pull and the name of the policy of a push: properties of the options object of the module functions, `{ overrides, state }` and `{ reader, policy, state }`, and optional parameters of the facade methods, `pullCspConfig(overrides?)` and `pushCspConfig(reader, policy?)`), and the terms and conditions (`pullTermsAndConditionsConfig` and the others, in `IdmConfigOps.ts`) for a type whose object has companion files: the JSON refers to each with `{ "file": ... }`, the names are made with `nameInStem` and `nameInFolder`, a reference is read with `referencedFilePath` and is never made by a placeholder (the reference after the fill has to be the one that the file writes but for the escape `\\${` that a pull wrote and the fill takes off, so that no placeholder, written however, can make a path, and no message holds the reference), and a pull that cannot write all of the files gives no file and one `refused` finding. The internal roles (`pullInternalRolesConfig` and the others, in `InternalRoleOps.ts`) are the second type with a list of objects, the first whose files are named after something other than the id, and the first that is not static. The organization privileges (`pullOrgPrivilegesConfig` and the others, in `IdmConfigOps.ts`) are a list whose files differ in `_rev` (`keepRev` of `splitList` may be a function of the id) and whose ids are three shapes of name, which the type checks after the engine's check of one name, in the merge, so that a push cannot write another config entity of the tenant; their pull reads one entity for each realm, and a realm without an entity is a notice unless the realm was asked for. The password policy (`pullPasswordPolicyConfig` and the others, in `IdmConfigOps.ts`) is the first type with one object in every realm and no list: it passes `RealmSingletonSpec` (the path of the file of a realm, the id of its object, whether the files keep `_rev`, whether the set owns the folder, and how to take the object out of a wrapper) to the four functions of `src/ops/internal/RealmSingletonEngine.ts`, which keep what is about the realms (the root realm of Cloud, a realm that cannot be read, the realm of the state, the check of the id before a request). The authentication settings (`pullAuthenticationSettingsConfig` and the others, in `AuthenticationSettingsOps.ts`) are the second, with an object that holds no id (`idOf` is `null`), a set that owns no folder, and `refuse` of the spec, the rule that a pull never writes a secret in the clear and a push never takes one, which the engine applies to the object of each realm on both sides and says only where, never what. The variables (`pullVariablesConfig`, `pushVariablesConfig`, `splitVariablesConfig`, `mergeVariablesConfig` and `variablesConfigType`, in `src/ops/cloud/VariablesOps.ts`) are a list whose pull holds no value: the file holds the placeholder `${ESV_<ID>}` that is made from the id, so the split refuses an id whose placeholder is not made of capital letters, digits and underscores (the fill of a placeholder stops at a name that is not) and reports the later of two ids that make one placeholder as a collision, and the push is its own loop over `runPerObject` that reads and writes each variable with `updateVariable` (which sends nothing for a variable that does not differ), because the engine of the lists writes one object with one request. They also show the order of the work for a type that takes a selection: write the functions without `select` first, pin their requests and results with a digest test (`src/ops/FileSetSelect.defaults.variables.unit.test.ts`), then add `select` and see every digest hold. The telemetry exporters (`pullTelemetryConfig`, `pushTelemetryConfig`, `splitTelemetryConfig`, `mergeTelemetryConfig` and `telemetryConfigType`, in `src/ops/cloud/TelemetryOps.ts`) are the pattern for a list whose objects have an `id` and not an `_id`, which the list functions of the engine do not take: they are composed from the functions for one file (`fileOfObject`, `assignFileNames`, `readFileSetJson`, `runPerObject`), the folder of a file is the category of its exporter, and the facade methods take that category before the selection, `pullTelemetryConfig(category?, select?)` and `pushTelemetryConfig(reader, category?, select?)`. The authorization policies (`pullPolicySetsConfig`, `pushPolicySetsConfig`, `splitPolicySetsConfig`, `mergePolicySetsConfig` and `policySetsConfigType`, in `src/ops/PolicySetOps.ts`) are the pattern for a type whose folder tree holds several sorts of object that need each other: one folder for each policy set, which holds the set and its policies, and one folder of resource types; the push writes the resource types, the sets and the policies of a realm in three steps with its own loop over `runPerObject`, each object with the function that imports one object of its sort, and a failure in a step stops the later steps of the realm. The IGA workflows (`pullIgaWorkflowsConfig`, `pushIgaWorkflowsConfig`, `splitIgaWorkflowsConfig`, `mergeIgaWorkflowsConfig` and `igaWorkflowsConfigType`, in `src/ops/cloud/iga/IgaWorkflowOps.ts`) are the pattern for an object whose folder holds a folder for each of its parts: a workflow has a folder with its JSON and one folder for each step, each with the JSON and the script, composed from the functions for one file, and a push is its own loop over `runPerObject` that publishes or saves each workflow. The service objects (`pullServiceObjectsConfig`, `pushServiceObjectsConfig`, `splitServiceObjectsConfig`, `mergeServiceObjectsConfig` and `serviceObjectsConfigType`, in `src/ops/ManagedObjectOps.ts`) are the pattern for a type whose pull takes what to pull from the caller, which the descriptor says with `needsInput`: the selection is read once and copied, there is one folder of files for each managed object type, and the split takes what was read for each search. The ESV secrets (`pullSecretsConfig`, `pushSecretsConfig`, `splitSecretsConfig`, `mergeSecretsConfig` and `secretsConfigType`, in `src/ops/cloud/SecretsOps.ts`) are the pattern for a type whose pull reads a list and then something for each object, and whose write carries a value that no file, no outcome and no error may hold: the split is given what the pull read, a push is its own loop over `runPerObject` that keeps what it did for each object in the outcome (`SecretsPushOutcome`), and a failed request that carried a value is kept without the request and without what the server answered, which can hold the value. Take the steps in this order.

1. **Find the owner.** It is the module that already reads and writes the type. A type with no module of its own and no reason for one stays with the module of its family (the config entities of the IDM are in `IdmConfigOps.ts`). Write down the requests that the type makes today and the bytes of the files it writes today. A pull reads the type's own entity with the function of its owner and does not go through the export, so its requests are those of that read, and the bytes of its files may differ from today's only in the cases that [the record on file sets](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md) lists; say in the pull request which of them the files of the type meet.
2. **Write the four functions in the owner module,** each taking one options object that ends in `state`. `split<Type>` and `merge<Type>` are pure and are exported from the module, not put on the facade. For a type that has one object in one file, the engine does the work (`src/ops/internal/FileSetEngine.ts`): `splitSingleton` writes the file, `mergeSingleton` reads it back, and `mergeAndWriteSingleton` runs the push; a type passes in the path of its file, its id and whether the file keeps `_rev`. The id of such a type is a constant of the type, and `mergeSingleton` refuses a file that holds another id (the push then sends nothing, and its outcome is the path of the file): a file set comes from a reader that the library does not control, and an id such as `../managed/x` would be a request to another path. The comparison is exact, with no case folding, no trimming and no Unicode normalisation, and the refusal never repeats the id that the file holds, because that id can be the value of a placeholder. A type with a list of objects has no such constant: an id that it reads from the content of a file and puts into a URL needs an exact check of its own, which is decided in [the record on naming and results](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md) (see "Results, findings, progress and large collections" below): the type names the shape of its id and the engine checks it. The check never compares the id with the name of the file that held it, because a push never reads a file name ([a name that does not fit in a file name is shortened and ends with a checksum](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md)). A type whose object holds no `_id` (the cookie domains of Cloud have `{ domains: [] }`) passes `idKey: null`, and a file at the root of the set owns no folder; the shared suite has a row for each of these shapes (the cookie domains for the first, `shape-root-file` for the second), and the cookie domains go through the api of the Cloud environment, whose scope is not the one of the IDM. `pull<Type>` reads the type from the tenant through the function that reads it today (`readConfigEntity` for a config entity) with one request for one object, and splits it; it does not go through the export, which would put `${NAME}` back for a value that the state holds. It returns a `PullResult`, the `VirtualFileSet` and the findings (none for a type with one object), and writes nothing. `push<Type>` merges, then writes through the import that exists today (the private `pushConfigEntity` for a config entity, which is private to `IdmConfigOps.ts`). A type that has no import function (the IDM authentication config is written with `updateConfigEntity`, the cookie domains with `updateCookieDomains`) calls `mergeAndWriteSingleton` itself, with the `write` that it needs. A type outside the IDM config entities writes its own functions around the engine's, in its own owner module, as the cookie domains do in `src/ops/cloud/EnvCookieDomainsOps.ts` (the shape of a file at the root of the set, which has no type yet, is shown by `shapeFunctions` in `ConfigTypeRegistry.singletons.unit.test.ts`), and the row of the shared suite says the scope that the api of the type checks. The pull gives the file set for whatever the tenant answers: an answer that is not an object is split as it is, as the command line always did. A type with a list of objects uses the list functions of the engine (`splitList`, `mergeList` and `mergeAndWriteList`, which check every id, and `assertBounded`; the toy type in `src/test/utils/ToyType.ts` shows them). The module imports no `fs`, prints nothing and wraps a failure in a `FrodoError` that keeps the cause. A push checks, before it writes an object, that the ESVs that the object names exist (`assertEsvPlaceholdersInDataBeforeWrite`, [the record on ESV placeholders](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md)): the engines do it for the object that they write, and a push that writes without an engine calls it itself, inside the failure path of the object and before the write. `src/ops/internal/EsvPlaceholderGuard.fileSets.coverage.unit.test.ts` fails for a push that does not, and `src/ops/FileSetPushes.esvGuard.unit.test.ts` needs a row for the type. The engine reads every JSON file of a file set with one set of rules for its placeholders (see `readFileSetJson`), so a type does not fill or parse such a file itself. A placeholder can make any value, an id included, so a type checks the filled id by the rule it has for an id, and only a reference to a file is compared with what the file wrote, with `parseAsWritten`, never with `JSON.parse`. `src/ops/FileSetPushes.wholeValuePlaceholders.unit.test.ts` runs every push of the registry on the golden folder of its type, and `FileSetPushes.placeholderIds.unit.test.ts` needs a row for a new type with an id.
3. **Write the descriptor** in the same module, as `<type>ConfigType` of type `ConfigTypeDescriptor`: `key` (the word the type goes by, in lower case), `scope`, `isStatic`, `deployments`, `exportOrder`, `importOrder`, `volume` (`bounded` unless the type can be larger than memory, in which case the engine refuses it), and `pull` and `push`, which are typed (`FileSetPull` and `FileSetPush` in `src/ops/OpsTypes.ts`, with the descriptor itself): a pull takes `{ state }` and gives a `PullResult`, a push takes `{ reader, state }` and gives `PushOutcome[]`. The order numbers are the place of the type in the lists of the command line, in tens: `exportOrder` in the Cloud list of the full pull (the KBA configuration is the 14th: 140), `importOrder` in the list of static types, which the full static pull and the full static push share (13th: 130). A type that is not static has no place in the second list: its `importOrder` is 1000 plus its `exportOrder`, which keeps it after the static types and the numbers unique (the internal roles have an `exportOrder` of 120 and an `importOrder` of 1120), and the number is internal to the library. A type that is exported inside another type's export (the config entities of the IDM) has no `export` and no `import` of its own.
4. **Add the descriptor to the list** `ConfigTypeRegistry` in `src/ops/ConfigTypeRegistry.ts`, in the order of a pull, and its owner module to the list of the owner modules in `ConfigTypeRegistry.unit.test.ts` if it is a new one. A module does not register itself.
5. **Write the golden folder** `src/test/golden/<key>/` by hand, from a captured entity with sample data only (made-up names, the sample host): `entity.json` is the entity as the tenant has it, with a `_rev`, a modified property, text that is not ASCII and a `${`; `files/` holds the files that the split must give, byte for byte; `owned-folders.json` lists the owned folders. The test compares them with `goldenDifferences`. A type with a list of objects has `entities.json` instead of `entity.json`, the list of the entities as the tenant answers with them (the golden folder of the locales shows it), and `files/` holds one file for each.
6. **Write the tests first,** and give each a negative proof (revert the production line, see the test fail, put the numbers in the pull request). A type with one object adds a row to the shared suite `src/ops/ConfigTypeRegistry.singletons.unit.test.ts` (its key, owner source, golden folder, path, owned folders, id, whether the object holds an id, the scope of its api, its four functions and the requests of its pull and push), which gives it the tests that every such type has: the split against the golden folder, the refusals of the merge, the requests of the pull and of the push, the body of the push (the golden file with its placeholders filled), that a token of another scope sends nothing, the outcomes, and a push of a file that holds another id, or an id that is a placeholder, that sends nothing and shows no value. A type with a list of objects adds a row to the shared suite `src/ops/ConfigTypeRegistry.lists.unit.test.ts` in the same way (its key, folder, whether its files keep `_rev`, the ids that are and are not ids of the type, what the tenant answers to its read, the url and the body of its write, and its facade names), which gives it the tests that every such type has: the golden folder, the check of an id and the findings, the names and the order of the files, the merge, the pull, the push and the round trip of the texts that hold `${`. What is about the type alone goes in `<Module>.<type>FileSet.unit.test.ts` next to the module: the requests of the read and of the import that the type makes today, compared with a stub adapter (`src/test/utils/StubAdapter.ts`) and with its recorded runs; the bytes equal to what the command line writes today; the rules of its entity. The helpers of these tests are in `src/test/utils/FileSetTestKit.ts`.
7. **Put the two methods on the facade type of the module** with TSDoc (`@param`, `@returns`; no `{@link}` to a symbol that the module does not export; no command line option), add the delegates to the factory, and run `npm run build`: it regenerates `src/lib/Help.ts` (commit it) and the types. `git status` must be clean after a second build.
8. **Check for secrets.** A type whose entity can hold a secret (an encrypted value, a password) never writes it in the clear: [secrets are never exported in the clear](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md). Say in the golden entity and in the pull request what the file holds for it. A type whose entity holds a secret that the tenant may answer with in the clear (the connector servers and the IDM authentication configuration) writes no file for it: its split looks at the whole entity, at any depth, for a member named `key`, `secret`, `password`, `sharedKey`, `clientSecret`, `apiKey`, `accessToken`, `bindPassword`, `keyStorePassword`, `ldapPassword`, `privateKey` or `token` (in any case, with or without `_` and `-`; the list is `SECRET_MEMBER_NAMES` of `src/ops/internal/SecretReferences.ts`, and a name is taken whole), which has to be absent, a reference `&{name}` or an encrypted value in the closed shape that IDM writes (`{ "$crypto": { "type": ..., "value": { "data": ... } } }`, which is not looked into beyond that shape), and the connector servers also need their four lists to be lists of objects; a reference with a default is refused, except the stock text of ForgeOps, `&{rs.client.secret|password}`, in the IDM authentication configuration. The split reports the entity as refused, with no file and no owned folder, and the pull gives one `refused` finding that names the first place and counts the others, never holds a value, and writes the names that came from the tenant escaped and cut, so that no file, error, message or output shows a secret. Not covered: other names, other types, the push, and what an encrypted value holds. A type whose pull does not refuse the object for a secret but replaces it with a reference to an ESV, `&{esv.<type words>.<name>.<place>}`, as the connector definitions and the remote proxies do, uses the one helper `src/ops/internal/SecretReferences.ts` (`replaceSecrets` takes the object, the type words of the reference, the name of the object, the namer of the pull and, when the names count only below one member, that member) and reports each reference as a `notice` finding that names the place and the reference and never the value (a name of a member is written with a control character, a format character such as an override of the direction or a zero width space, and a line or paragraph separator as an escape); before the push writes the object it asks whether the ESV that a reference names exists (step 2), and refuses the object when it does not.
9. **Say what MCP does with them.** The registry infers `export` for a pull (medium risk, not mutating, never in the read-only dispatch) and `import` for a push. Until the MCP server offers file sets, give each of the two ids an entry `{ excluded: true }` in `src/mcp/CapabilityMetadata.ts`, with the reason in a comment. A method name that has `secret`, `password`, `token`, `credential`, `serviceAccount`, `apiKey` or `privateKey` in it is classed `critical` by `inferRiskClass`, whatever the verb.
10. **Run the conformance test** `src/ops/ConfigTypeRegistry.types.unit.test.ts`, which walks the list: every key and order number is used once, every `pull` and `push` is on the facade exactly once and in `Help.ts`, and every type has a golden folder. The test next to it, `ConfigTypeRegistry.unit.test.ts`, fails for a `pull` or `push` function that no descriptor names.
11. **Check:** `npm run check`, `npx tsc --noEmit`, `npm run test:only -- src/ops/ConfigTypeRegistry src/ops/<Module> src/mcp/CapabilityRegistry`, and the whole suite once.
12. **Change the consumer in its own pull request,** after a prerelease of the library carries the new functions. The library pull request does not change a consumer, and a consumer that keeps its own copy of the type removes it in the pull request that calls the library. For the command line that is: delete the module of the type, make the two command bodies call the library through the adapters that write and read a file set, change the steps of the full pull and push, change the tests that name the module, add a fake-tenant test, and let the recordings replay. They replay unchanged only where the requests are unchanged: a request that the move changed (a pull that reads the entity where the command line exported it) needs a new recording, which a maintainer makes, and nobody edits a recording by hand.
13. **Say in the pull request** which tracking issues it is part of (`Part of`, never `Closes` on a tracking issue) and what you could not verify without a tenant.

**Results, findings, progress and large collections.** [The record on naming and results](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md) decides how a new function reports. A function for a configuration type returns everything that its caller needs to decide an exit code, as data: a pull returns a `PullResult` (`{ fileSet, findings }`, where a `PullFinding` is a collision, a refused id, an unreadable entry or an entry that is not of the type, never silent), a push returns `PushOutcome[]`, and a new function takes no per-object result callback, nor does any push of a file set ([the push of a file set takes no per-object result callback](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0033-the-push-of-a-file-set-takes-no-per-object-result-callback.md)); the `resultCallback` of the heritage functions stays until they are moved. Progress goes only through the progress indicators (`createProgressIndicator`, `updateProgressIndicator` and `stopProgressIndicator`, which a consumer plugs in with `state.setCreateProgressHandler` and its siblings) and messages only through the print and debug handlers. Every pull returns a `PullResult`, with an empty list of findings for a type that has one object, so the first list type no longer decides how findings travel or how an id is checked. A collection that can be unbounded (managed objects, OAuth2 clients where dynamic registration is on, users, logs) is not a file-set type: it is read as an `AsyncIterable` of pages on the cookie paging of the API layer, a failed request throws out of the iteration with the last good cookie, a problem with one entry is a finding of its page, and a file-set type carries a `volume` (the type `Volume`) that makes the engine refuse an unbounded one. A push checks each id before it reaches a URL: the type names the shape of its id in `idPrefix` (a prefix plus one safe segment; empty, one safe segment; or `null`, an id that is never put into a URL), the engine checks a segment with `isRequestSegment`, and it refuses a second file with the same id and an `_id` whose raw text holds `${`. The engine functions for a list type are `splitList`, `mergeList` and `mergeAndWriteList`.

### A configuration type that is visited by realm

Some types have one list of objects in every realm, and some of them one list for each group of objects in a realm (the agent types): the trusted JWT issuers, the CIMD profiles, the software publishers and the agents are files `realms/<realm folder>/realm-config/agents/<agent type>/<name>.json`, where the folder of the root realm is `root`. Such a type has `scope: 'realm'` in its descriptor, is not static, and takes the list functions of the engine (`src/ops/internal/FileSetEngine.ts`) in their form for realms: `splitRealmList` (pure: what the tenant answered for each realm, as `RealmAnswer`s, into a `PullResult`), `readAndSplitRealmList` (the pull: it reads each realm that is visited with the state set to it, and splits), `mergeRealmList` and `mergeAndWriteRealmList` (the push). The first type that was written this way is the CIMD profiles in `src/ops/OAuth2CIMDProfileOps.ts`; copy it and change what differs. The secret mappings in `src/ops/SecretStoreOps.ts` (`pullSecretMappingsConfig` and the others) are the same pattern with a folder of the realm that is not an agent folder, `realms/<realm folder>/secret-mappings`, and no agent type: its `specOf` returns that folder and an empty prefix, and the root realm is `offered: false` on every deployment. The steps, besides those of the previous section:

1. **Name the folder.** The type gives the engine a `RealmSpecOf`: the folder of a list in a realm (`agentFolderOf(realmFolder, agentType)`), what an id looks like (`idPrefix: ''`: one name, which also keeps `..`, `a/b` and `${` out of a request), and how a file is named after its id (`nameOf`: `encodedName` for the types whose files were always written with `%XX` for the characters of a path, the colon included, and the default for the others). A type with a folder for each group of objects in a realm passes `groupsOf` to the push (the folders below `agents`) and reads each kind with its own `group`.
2. **Write the read of a realm.** It gives a `RealmRead`: `{ offered: false }` for a realm that does not offer the type (a finding of the kind `notice`), or the `lists` of the realm, each with the objects and the objects that it was asked for and could not give (`failed`, each `unreadable` or `refused`; the message states the reason and never holds the id). An id that is not one name is never sent in a request: `refusalOfListId` gives the finding for it before any read. The objects are in the plain shape (`plainObjects`): a property that is set is its value, and one that is unset, inherited or `null` is left out.
3. **Keep the three options and the order of the facade parameters.** `realm` (one realm, or every realm of the deployment), `select` (the ids to read, for each realm; for the agents, for each realm and agent type. A type whose read can name an object by its id reads exactly the ids named and sends no list (the trusted JWT issuers, the agents, the AI agents); a type whose read is a list lists and keeps the ones that were named (the CIMD profiles). A realm that the selection does not name is not read, and a pull that was given a selection owns no folder: a partial read cannot say what the tenant no longer has) and `overrides` (`RealmOverrides`: for each realm, entries with an id and the values to merge into the object, matched ignoring case). The facade method takes them as positional parameters (`pullCimdProfilesConfig(realm?, select?, overrides?)`, `pushCimdProfilesConfig(reader, realm?)`), not as one object: the generator of the help reads a method whose first line holds no `{`.
4. **Ids of findings and outcomes name the realm.** The id of a finding or an outcome of an object is `<realm folder>/<id>`, and `<realm folder>` for the realm itself (`root` for the root realm). A realm that cannot be read is a finding of the kind `unreadable` and leaves no owned folder, so that a caller that cleans owned folders removes nothing for it; a realm that does not offer the type, an entry of the overrides that matched no object, a key set that was not written and the root realm of a Cloud deployment (it has no configuration of these types, and no request is sent for it) are findings of the kind `notice`, which does not fail a run. The push says the same for a realm that does not offer the type with one outcome for the realm that has `skipped` (a text) and no `error`: nothing was sent for its files and nothing failed, so a caller can tell skipped from pushed and the exit code of a run does not change. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), and a realm whose name no folder can have (a part of more than 255 bytes) is a `refused` finding: a realm folder is not cut, because a push takes the realm back from the name of the folder.
5. **Use the two steps of the engine where the type needs them.** `afterOverrides` runs on the data of an object after the overrides are merged in and before the file is written, and says what it did (each sentence is a `notice`): the replacement of a key set that holds private or symmetric key material by `${<ID>_JWKSET}` runs there, so that a key set that an override put in is replaced too (`redactKeySetsAfterOverrides` in `src/ops/internal/AgentKeySets.ts`); a `jwkSet` that is a text that cannot be read as strict JSON (cut off, a PEM key, base64, more than three levels of text), or is deeper than 16 levels, longer than 1 MiB or larger than 100,000 parts, could hold a private key and is replaced too, with a notice that says that it could not be read (the reader never throws: whatever it cannot walk is `unreadable`); and the raw text of a key set that looks public is looked at as well, for a private or symmetric member name or a PEM block, because the parser keeps the last of a member that is written twice and does not read a text in a member that is not a key. `fillValuesOf` runs on the text of a file before its placeholders are filled and gives the value for the names that stand for more than a plain value: a name that stands for a whole key set is filled with the key set as it is, with its quotes escaped (`keySetFillValues`). A type that needs neither leaves them out, and its files are what they were. A push has a third, `beforeWrites`: it runs once for each realm that offers the type and has a file that can be used, with the state set to the realm, after the question about the type and before the first write, with the objects of those files, so that a type that needs something of all the files of a realm (the ids of the names that its files use) asks for it once for the realm and not once for each file; what it throws is not an outcome, and the writes go on.
6. **A push never sends what the tenant keeps for an object** (`withoutOperationalAttributes`), and refuses a file whose `_type` is not the type of its folder before any request, and one whose `_type` is not an object (`declaredAgentType`): the file set comes from a reader that the library does not control, and the agent import that handles every agent type routes by `_type`. Two files of one folder whose ids differ only in case are one object on the server: the engine fails the later one (in the order of the paths) with an error that names the path of the earlier. The error of a write that the tenant refused is given back without the request that failed (`withoutRequest`), because the body of a request can hold a key set. One object has one writer: the agent types that another type of the registry pulls are never listed, read or written by the `agents` type (`AGENT_TYPES_OUTSIDE_AGENTS_CONFIG` in `src/ops/AgentOps.ts`: the agent types that the type `agents` leaves alone because another type or module has them), and `src/ops/AgentOps.fileSetOwners.unit.test.ts` walks the agent types that the recordings list and requires each to have exactly one owner.
7. **A type that is two objects that the library joins** (the AI agents: an object of Access Management, and on Cloud and ForgeOps an identity of IDM with its owners and privileges) writes both from one file, and writes a reference to data of a tenant by name, so that the file makes sense on another tenant: a user by its `userName`, an application by its name. The push finds the ids of the names before the first write of a realm, with one request for each kind and each chunk of 40 distinct names for all the files of the realm that will be written (`resolveUserIdsByName` and `resolveApplicationIdsByName`, through the `beforeWrites` step of the engine; a file that is refused asks for nothing); a name that has no match or several fails that link and no other, and nothing is guessed. A name is shown in a message with every control and format character written as an escape, and a name that holds a control character is not looked up. Every id that the FILE holds and that goes into a path or a reference (the id of a privilege, of a group, and of the identity that the file names) has to be one name (`isRequestSegment`, no `${`): a file that holds another is refused whole before its first request, with an error that names the part and never holds the value, because the file set comes from a reader that the library does not control; a file whose second half is malformed (not an object, a privilege twice) is refused whole too. An id that comes from the TENANT (the identity in the answer to the write, an id that a name was found to stand for) has to be one name as well, and is checked when it is used: that part fails, and the object of Access Management stays written. The identity that is linked is the one that the tenant answered for the write, never the one that the file names. A thing that the file does not name is never removed.
8. **Test it** with a row in the shared suite `src/ops/ConfigTypeRegistry.realmLists.unit.test.ts` (the golden folder, the realms, the root realm, a realm that fails, a token of another scope, hostile realms and ids, the overrides, the selection, the key sets, the order of a push, the texts that hold `${`) and a golden folder `src/test/golden/<key>/` whose `entities.json` is the answer of the tenant for each realm (for the agents, for each realm and agent type), whose `files/` holds the files under their paths, and whose `owned-folders.json` lists the owned folders. What is about the type alone goes in `<Module>.<type>FileSet.unit.test.ts`: the requests that it makes, which are the requests of the command line before the move.
9. **A type whose objects keep a text in a file of their own** (the scripts: `realms/<realm folder>/scripts/scripts-config/<id>.json` with a reference, and the text in `scripts-content/<context>/<name>.js`) gives its `RealmSpecOf` a `companions` member: `planOf` says for each entry of the answer which JSON and which text files it becomes (or that it is not of the type, or that it is refused), `readTexts` reads the text back on a push (with `readReferencedTexts` of `src/ops/internal/ObjectFolderEngine.ts`, which refuses a reference that leaves the folder or that a placeholder made), `ownedFolders` names the folders of the texts, and `esvCheckedByWrite` names the members whose text the write of the type checks itself, so that the engine does not ask the guard twice (`esvCheckedByWriteOnly` says that the engine checks no member at all because the write is the only check, which the scripts need because the commands checked the script text only). The engine plans every object before it names a file, writes the text as given, and refuses an object whose file is the file of another on a file system that ignores case. The first type written this way is the scripts in `src/ops/ScriptOps.ts`.
10. **A type whose pull and push can be narrowed to one object or to some** passes the `select` of its facade methods to the engine as an `ObjectSelector` (`src/ops/OpsTypes.ts`): exactly one of `id`, `name` and `prefixes`. The scripts are the first (`pullScriptsConfig(realm?, select?)` and `pushScriptsConfig(reader, realm?, select?)`); it is not the list of ids that the `select` of the CIMD profiles, the trusted JWT issuers and the agents is, which names the objects to read for each realm and sends no list for them. `checkSelector` says what is refused (a pull gives one `refused` finding and sends no request, a push throws before it lists or reads a file): it reads the selection once and only as plain values of the object itself, so a getter, a member that is not enumerable, a list with a hole and a `Proxy` that throws are refused too (a member that only the prototype holds is not read: it is ignored when the selection holds one member itself, and refused as none when it holds none), and the engine reads the copy through `ownSelectorMember`, never the object of the caller; a type whose standalone functions take the selection in their options reads it with `selectionOf`, so that a changed `Object.prototype` cannot make one. A pull reads exactly what the pull of every object reads and splits it all, so that the names of the files and the collisions are those of the full pull, and then keeps the files and the findings of the selected objects (`isSelected` matches an object by the `id` and `name` that it has); the file set owns no folder. A push lists and reads every file, fills it, and matches the object as the filled file holds it: it reads the text of, checks the ESVs of, and writes only the selected objects, and a file that cannot be used keeps its error unless a selected object was found in another file of the realm. Test it with a differential case that pins the pull and the push without a selection byte for byte (`src/ops/FileSetSelect.defaults.unit.test.ts`), the rows of the type in `src/ops/FileSetPushes.esvGuard.unit.test.ts` for a selected push, and the test of the type (`src/ops/ScriptOps.scriptsSelect.unit.test.ts`). The themes (`src/ops/ThemeOps.themesSelect.unit.test.ts`, through the engine for a folder for each object, which owns the folder of each theme that was written) and the services (`src/ops/ServiceOps.servicesSelect.unit.test.ts`, which take the id only: `checkSelector(select, ['id'])` refuses the other two, and the pull reads the list and then only the selected service) take it as well, and what the three have in common is in `src/ops/FileSetSelect.themesServices.unit.test.ts`. A push that visits every realm of a file set takes `realmOrder` (`realmOrderOf`, `realmsOfTree`): the order of the names of the realms, which is the order that a push always had, or the order of the names of the folders.

### A configuration type whose objects each have a folder

Some types are many objects that each have a folder with a JSON and the files of the texts that a person edits (a script, a page, a style sheet): the custom nodes, the email templates, the custom endpoints, the schedules, the connector mappings and the managed objects are `custom-nodes/nodes/<name>/<name>.json` and `<name>.js`, and so on. The steps of [adding a configuration type to the file-set registry](#adding-a-configuration-type-to-the-file-set-registry) apply, and the work of the split and the merge is the engine's (`src/ops/internal/ObjectFolderEngine.ts`): the type gives it an `ObjectFolderSpec` and the function that writes one object.

1. **Say what the type is.** `folder` (the folder of the type), `idPrefix` (what an id looks like: `endpoint/` and one name, or `''` for one name), `idProperty` (the member that holds the id, `_id` unless the type says otherwise: the connector mappings are known by their `name`), `keepRev`, and `missingFileFails` (a folder without its JSON is a failed object, or is skipped, as the type did).
2. **Decide for each entry** in `planOf`: `{ notOfType: '<reason>' }` for an entry that is not an object of the type (a `not-of-type` finding, which leaves the folder owned), a refusal (`ObjectFolderRefusal`, a `refused` finding) for one that cannot be written, or a plan with its `name`, the longest ending that a file of the object has (`suffix`, so that a long name is cut once and every file of the object has the same cut name) and `extract`, which makes the files and a copy of the object with a reference, `{ "file": "<file name>" }`, in the place of each text. A message holds no id and no value of the answer.
3. **Say which references a push reads** in `referencesOf`, each with the keys that lead to it (`at`), so that the engine checks that the reference is the one that a pull wrote and was not made by a placeholder, and the function that puts the text in its place. A file that the type names itself has no `at`.
4. **Write the one object with the function that the type used.** `mergeAndWriteObjectFolders` reads the folders in the order of their names and calls `write` for each, one object and one call, so that the requests stay what they were; its error is kept without the request. A write that does nothing although nothing failed answers `{ skipped: '<reason>' }`.
5. **The texts are raw.** A pull does not escape a `${` in a text file and a push does not fill one; the JSON escapes on a pull and fills on a push, as every file of a file set does.
6. **Prove what the folder protects.** Write the files of a pull that refused one object to a real folder with `writeFileSet` of `src/test/utils/FileSetTestKit.ts`, which cleans the owned folders as a command line does, and show that the folder that the pull lacks is still there.
7. **A pull that can name its objects** takes a list of names, `select` (the email templates: `pullEmailTemplatesConfig(select?: string[])`, the names without the prefix of the id). Left out, it is the pull of the list. Given, it reads only those names, one request of the read of one object for each name in the order given (a name that is given twice is read once) and no list, and splits what it read with the same engine, so that a template has the same files, byte for byte, in a pull of the names and in a pull of the list. A name that is not one name of a request (`refusalOfListId` of the id that the name makes) is a `refused` finding and sends nothing; an object that the tenant does not have, cannot be read or answers with another id is an `unreadable` finding that names it, and the others are still read; an empty list reads nothing and is one `notice` finding, not an error. The set owns the folder of each object that it wrote (`email-templates/<name>`) and not the folder of the type: a read of some of the objects cannot say what the tenant no longer has for the others, but the folder of an object holds nothing else, so the files that the tenant no longer has for a named object can be cleaned. This differs from a type that is visited by realm, whose selection owns no folder, because the folder of a realm or of an agent type holds many objects. An object that was not written owns no folder, so that what lies there stays. The engine does not know the selection: the type makes it, so that `ObjectFolderEngine.ts` stays the one engine of the list.

### A configuration type that is written with a request for a group of objects

Two types are visited by realm and are not written one request for each object: the themes (one config entity of IDM holds the themes of every realm, so the push of a realm is one read and one write for all its themes) and the services (a service of Access Management and its next descendents, written in more than one request, which is not atomic). `pullThemesConfig` and `pullServicesConfig` with the other functions of the two modules are the pattern. The themes use the engine for a folder for each object and the services use the helpers of the file-set engine (`assignFileNames`, `fileOfObject`, `readFileSetJson`), and both have a realm loop of their own, in the owner module: which realms are visited, a realm that fails leaves the others, the root realm of Cloud, and ids that name the realm.

1. **Order of a push.** `resetEsvNamesWrittenInFiles` is the first statement. `runPerObject` gives the outcome for each object. In its `work` function the check of the ESVs (`assertEsvPlaceholdersInDataBeforeWrite` with `fromFiles: true`, in a `try` whose `catch` calls `withoutRequest`) comes before the first request that writes. A push that writes a group of objects with one request checks each object, leaves the refused ones out of the write, and does not write at all when none is left. Add the push to `PER_OBJECT_SITES` and `PUSHES` of `EsvPlaceholderGuard.fileSets.coverage.unit.test.ts` and a row to `FileSetPushes.esvGuard.unit.test.ts` and `FileSetPushes.failedRequest.unit.test.ts` (the second takes `reads` for what the push reads before it writes).
2. **A failed write is an outcome, never a throw.** The outcome holds the error without its request (`withoutRequest`): the request holds the bearer token and the body of the write. When one request writes a group, every object of the group has that error as its outcome.
3. **Count the requests.** A test that counts them (the themes: one read and one write for each realm, however many themes) fails when the code makes one for each object.
4. **Say which differences from the commands are visible** in [MIGRATION.md](MIGRATION.md), as the item for these two types does.

### A configuration type whose objects are made of the objects of other types

The applications (`pullApplicationsConfig`, `splitApplicationsConfig` and `applicationsConfigType` in `src/ops/ApplicationOps.ts`) are one folder for each application that holds what the application owns: its record, its OAuth2 client, its SAML2 providers, its connector and its mappings. Each object keeps its one writer ([a configuration type has one owner in every layer](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md)): the split asks the module of a provider, a connector or a mapping for the text of its file (`splitSaml2ProvidersConfig`, `splitConnectorFileTexts`, `splitMappingsIntoFolder`) and does not serialize it itself, so that the references of the secrets are the ones that the own pull of the object writes. The file of the OAuth2 client is the one exception: it is made in `ApplicationOps`, because no type of the file sets writes an OAuth2 client yet, and the type of the OAuth2 clients takes it over. What applications share (the scripts and the circles of trust) is named with the split of its type over every object of the realm, only the files of the ones that are used are kept, and the folders of those types are not owned. A name that depends on others (a folder, a variable, a reference) is decided over every object, also in a pull that was given a selection. A folder of an application is owned only when everything that the record names is in it.

`pushApplicationsConfig` takes one application at a time and has no engine: in the `work` function of its `runPerObject` it reads everything of the application and checks it (the files of the folder, the shared scripts and circles of trust, and the ESVs that the objects name) before it sends the first write, and it writes the record last. It writes the record and the OAuth2 client itself. Every other object is written by the push of its type, over a reader that holds only the files of the application under the paths of that type, so that no module gets a second writer and the checks of a type are the same in both places. A file that names another object than the record refuses the application.

### A configuration type of two parts that go to two places

The global CORS configuration is one file with two parts that go to two places: the global service `CorsService` of Access Management (the entry and its configurations) and the IDM configuration `servletfilter/cors`. `pullCorsConfig` and `pushCorsConfig` in `ServiceOps.ts` are the pattern for such a type, which no engine of the file-set registry handles: one file made with `splitSingleton` and read with `mergeSingleton`, one `runPerObject` with one object for each part, and the ids of the outcomes are the ids of the places (`servletfilter/cors`, `CorsService`) and never the ones that the file holds. A pull reads the parts in a fixed order and ends with an error that names the part when one cannot be read, so that no file is made from half of them. A push attempts every part, so that a failed part does not keep the other from being written; a part that a deployment cannot take (IDM on a classic deployment) is skipped with a reason, never sent; a part that the file does not hold for a deployment that needs it is the error of its outcome with no request; and the split applies the checks of the push that a pulled file can fail to the part that every deployment has (the service), so that a file that a pull wrote is never refused for that part, while the part that only some deployments have is checked when it is pushed (the IDM member of a file from a deployment without IDM is `{}`, and a push to a deployment with IDM refuses it). A push replaces each part whole and deletes nothing, and says so. The ESV check runs before each write, in the same `try` that keeps the request out of the error, and the type has a row in each of the two tables of `FileSetPushes.esvGuard.unit.test.ts` and `FileSetPushes.failedRequest.unit.test.ts` (one row for each part in the second). Name the differences from the commands in [MIGRATION.md](MIGRATION.md).

### Decision records

Lasting decisions are written down in [decisions/](decisions/README.md) (decisions that span repositories are core records, the same file in every repository a record binds, in [decisions/core/](decisions/core/)). Accepted records are binding until a newer record supersedes them, so read the ones near your change, and when your pull request changes a decided behaviour, add a record or supersede one in the same pull request. `npm test` checks the records' front matter, sections and index. The folder is `decisions/` and not `docs/decisions/` because `docs/` here is regenerated typedoc output.

### Working with coding agents

`AGENTS.md` at the repository root and the files in `.github/instructions/` give coding agents (GitHub Copilot and others) the short version of this guide: the build and test commands, the hard rules, and checklists that load when a matching file is edited. They link back here for the detail, so keep this guide current and treat those files as an index into it. When a rule changes, change it here first and then in the instruction file that points at it.

`AGENTS.md` opens with the five laws that get broken most, each with its reason and the check that catches it, and stays short; what matters for part of the code goes into a file of `.github/instructions/`. Claude Code does not read that folder: it reads `.claude/rules/`, which is generated from it ([core 0026](decisions/core/0026-agent-guidance-has-one-source-and-per-tool-copies-are-generated-from-it.md)). After you change an instruction file, run `npm run generate-claude-rules` and commit the result; never edit a file of `.claude/rules/` by hand. `npm run generate-claude-rules -- --check` lists what differs, and `src/claudeRules.test.ts` fails for it. To see which instruction files a Claude Code session loaded at launch, run `/context all` and read the memory files; to see which rules it has loaded since, ask the session. A source in a subfolder of `.github/instructions/` keeps its path in `.claude/rules/`.

Step-by-step procedures (build the library, record tests, write a decision record, review an agent's pull request, change the CI pipeline, release the library) are skills in [.claude/skills/](.claude/skills), which Claude Code and the GitHub Copilot cloud agent load on demand. They link the rules above and never restate them.
