# Frodo Library — Toolchain and Build Environment

This document explains every piece of frodo-lib's toolchain: what it does,
why it is the way it is, and the details you need when something breaks. It
is the companion to [PIPELINE.md](PIPELINE.md); the CLI keeps its own copy
(`docs/BUILD-ENV.md` there) for the pieces that differ (binary packaging,
SEA, Homebrew).

_Last updated: 2026-10-05 (v5.0.0-1 premajor train)._

---

## 1. The 30-second map

```
TypeScript sources (src/)
  │
  ├─ jest 30 .............. test (test counts shift with the suite; see §4)
  │
  ├─ generate-help ........ scripts/generate-help.mjs (help data for frodo-cli)
  ├─ tsdown (rolldown) .... bundle src/index.ts -> dist/index.mjs + dts (one ES module build)
  ├─ postbuild-dist ....... scripts/postbuild-dist.cjs: index.d.cts copy, createRequire hardening, dist/ file check
  ├─ tsc .................. emit types/ (the public type surface)
  │
  ├─ typedoc .............. docs/ (GitHub Pages on release)
  │
  └─ eslint + prettier .... lint & format (ESLint 10 native flat config; Prettier owns import order via the ianvs sort-imports plugin)

Dependency/replacement history (2026-10):
  esprima->acorn, jwk-to-pem->node:crypto, replaceall->String.replaceAll,
  node-jose->jose, node-forge->@peculiar/x509, tsup->tsdown

Release automation:
  ├─ dependabot.yml + dependabot-auto-merge.yml (calls the shared gearsnlevers/dependabot-auto-merge-action)
  ├─ ruleset "main-branch-protection": Build + Test gate + Cross-Platform gate + Records integrity required
  └─ pipeline.yml: version bump -> build -> test -> npm trusted publish -> release -> Pages docs
```

---

## 2. Bundler: tsdown (replaced tsup 2026-10)

**What it does**: bundles `src/index.ts` into one ES module build that both
`import` and `require` load (Node.js 22.12 or later; [decision record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0020-frodo-lib-ships-one-es-module-build-that-commonjs-programs-can-require.md)),
then `scripts/postbuild-dist.cjs` finishes `dist/`:

| Output                        | Role                                                                                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dist/index.mjs`              | the one JavaScript build (~7.5 MB): the target of `main` and of the `"import"` and `"require"` conditions. Its `createRequire(import.meta.url)` line is hardened by the post-build step         |
| `dist/index.mjs.map`          | source map: line and column mapping, no source text (`sourcemapExcludeSources`); `npm run test:packed` fails on a map that embeds it                                                              |
| `dist/index.d.mts`            | type surface (tsdown, oxc resolver). Since #687 (4.12.0), re-exports all 120 data-model type names from the root entry — this is the supported consumer type surface                             |
| `dist/index.d.cts`            | a byte copy of `index.d.mts`, written by the post-build step; the `"require"` condition names it so that TypeScript under `node16` and `nodenext` accepts a `require`                            |
| `dist/index.d.mts.map`        | declaration map                                                                                                                                                                                  |
| `types/`                      | the full per-file public type tree (kept on tsc deliberately — same emitter as before, per plan). Serves the deprecated `./types/*` deep-import subpath; scheduled for removal in a future major |

The post-build step fails the build unless `dist/` holds exactly those five
files and the bundler emitted the one `createRequire(import.meta.url)` line it
expects, so a bundler change that adds a second build or a second line is
noticed at once.

**Why tsdown**: tsup is unmaintained and had a real defect (below). Build
time dropped from ~3.0 s to ~1.75 s. Verified at migration: 62/62 export
keys identical to a fresh tsup build, `are-the-types-wrong` all green.

### 2.1 The tsup defect (why the migration was not optional)

With tsup's default `splitting: true`, CJS output was produced by building
ESM then converting via **sucrase**, whose class-field lowering corrupted
comma-sequenced constructor bodies (jose error classes) into invalid JS —
`SyntaxError: Unexpected token ','` at require time. Workaround
(`splitting: false` for CJS) shipped in #672; the real fix is tsdown (#674).

### 2.2 tsdown configuration facts (the ones that bite)

- **Config must be `tsdown.config.mts`** — this repo is `"type": "commonjs"`
  and Node 24's config loader cannot load an ESM-syntax `.ts` config here
  (the CLI, being `"type": "module"`, uses plain `.ts`).
- One config object is exported: the ES module build. There is no CommonJS
  config any more: CommonJS programs `require()` the `.mjs` file.
- `outputOptions: { codeSplitting: false }` keeps the build one file. The
  library imports the Polly setup with a dynamic `import()` in
  `src/api/BaseApi.ts`, only for a process that sets `FRODO_MOCK`; with
  splitting on, rolldown writes that module and the code it shares as three
  more files (`lib-*.mjs`, `rolldown-runtime-*.mjs`,
  `SetupPollyForFrodoLib-*.mjs`) and `scripts/postbuild-dist.cjs` fails (found
  0 `createRequire(import.meta.url)` lines in `index.mjs`). With splitting off
  the module stays in `index.mjs` as a lazily evaluated wrapper, so a process
  without `FRODO_MOCK` neither evaluates the Polly packages nor an extra file.
  `test:packed` (T10) proves that with the packages of record and replay
  installed: a process without `FRODO_MOCK` loads none of them, and leaves
  `fs.close` and `fs.closeSync` alone (graceful-fs, which Polly's file
  persister loads, replaces both the moment it is evaluated, and the library
  used to evaluate it on every load; now only a process with `FRODO_MOCK` has
  them replaced). Verified with tsdown 0.23.4 and rolldown 1.2.15.
  Side effect of the option: rolldown no longer scope-hoists the whole bundle
  as one module but wraps every module in a lazy init function
  (`grep -c '^var init_' dist/index.mjs`: 1 before, 322 now; `index.mjs` about
  34.7 KB larger). The export shape of `frodo`, `state` and `FrodoError` is
  identical over 3,628 property paths, `index.d.mts` is byte identical,
  `require()` is still about 15% faster and `test:packed` passes. It changes how
  a consumer's module initialisation runs, so a CLI pull request that pins a
  library built with it runs the full CLI suite, not only a sample.
- `dts: { resolver: 'oxc' }` is ~5× faster than `tsc`; `fixedExtension:
false` keeps the `.mjs` and `.d.mts` names that `exports` points at.
- `deps.neverBundle` lists every devDependency (tsup bundled them too —
  that is why this repo has no `dependencies` field yet effectively ships
  runtime deps inside the bundle).
- **Dependency-placement rule** (same as the CLI's, see the CLI's
  BUILD-ENV.md §2.2.1): packages imported by shipped code belong in
  `devDependencies` — the bundler inlines those and the npm package
  stays zero-dep (`dependencies` stays empty, `npm audit --omit=dev`
  stays empty). tsdown externalizes anything listed under
  `dependencies` unless forced via `deps.alwaysBundle` (tsup equivalent:
  `noExternal`) — never needed here, and it would break consumers who
  rely on the zero-install-weight design. Confirmed as the intended
  convention when the CLI hit exactly this trap with the `@inquirer/*`
  packages (cli #772, 2026-10).
- **Record and replay is not bundled** (core 0038): `@pollyjs/*` are
  `devDependencies` listed in `recordReplayPackages` of `tsdown.config.mts`,
  so the published package holds no recorder. Listing them is not enough:
  rolldown hoists a static import of an external package to the top of
  `dist/index.mjs`, so `src/utils/SetupPollyForFrodoLib.ts` loads them with
  `await import()` inside a `try` (a bundler such as esbuild leaves an
  `import()` in a `try` that it cannot resolve for run time, which is what
  keeps a consumer's bundle building). `test:packed` holds it: T9 (no static
  import of a package, nothing of Polly bundled), T11 (record and replay with
  the packages installed) and T13 (without them, refused before any request).
- `target: 'es2022'`.
- `npm run dev` (`tsdown --watch`, then `tsdown --dts-only`) does NOT run the
  post-build step: a watch build leaves `dist/` without `index.d.cts`, with the
  plain `createRequire(import.meta.url)` and without the `'module.exports'`
  export. That is enough for the CLI link (it reads `types` and bundles the
  `.mjs`), but `npm run build` is the only complete build: run it before
  `npm run test:packed`, a pull request or a release check.

### 2.3 The axios dts patch (`prepare` — do not remove)

rolldown-plugin-dts **cannot bundle CommonJS `.d.cts` declaration files**,
and axios's exports map sends `require`-condition type resolution to
`index.d.cts`. Without the patch `npx tsdown` stops with "CommonJS dts modules
cannot be bundled by rolldown-plugin-dts" and `MISSING_EXPORT` errors for
`AxiosInstance`, `AxiosRequestConfig` and `AxiosResponse` (checked on
2026-11-21 with tsdown 0.23.4 and axios 1.21.0: exit code 1 without the patch,
0 with it). `scripts/patch-axios-types.cjs` (registered as `prepare`) rewrites
the require condition's `types` entry to `./index.d.ts` inside
`node_modules/axios/package.json` — idempotent, exits 0 when axios is absent.
If the dts build ever fails with "CommonJS dts modules cannot be bundled",
this patch is the first thing to check. The CLI does not need this (it does
not bundle dts).

**Why `prepare` and not `postinstall`**: npm runs `prepare` on `npm ci` and on
a plain `npm install` in this repository, and before `npm pack` and
`npm publish`, but not when someone installs the published package from the
registry. A `postinstall` script ships in the package and runs on every
consumer install, although axios is bundled and there is nothing to patch
there; and npm 11.21 and npm 12 list it as an install script that is not
covered by `allowScripts` (npm 12 prints "install scripts blocked"; npm 11.14
and older print nothing). npm 12 lists a dependency's `prepare` only for a
source that is not a registry (git, a file, a URL or a link). So, measured with
npm 12.0.2: registry installs print no notice for this package; a file-path
install (`npm i ./rockcarver-frodo-lib-<version>.tgz`) still prints one notice,
now naming `prepare`. That is accepted: nobody installs the library that way.
The script is not in the `files` list either, and `npm run test:packed`
(check T1) fails when the packed `package.json` has a `preinstall`, `install`
or `postinstall` script or the tarball holds a `scripts/` folder.

**Contributor rule**: use `npm ci` (it runs `prepare`). After
`npm ci --ignore-scripts` run `node scripts/patch-axios-types.cjs` before
`npm run build`; nothing else needs it. The `Build` job of the pipeline runs
`npm ci`, so the patch is in place there.

**The axios-retry augmentation** (plugin `keep-axios-retry-augmentation` in
`tsdown.config.mts`): axios-retry's declarations add `'axios-retry'` to the
request config of axios with a `declare module 'axios'` block, and
rolldown-plugin-dts 0.31.3 and later fails the build on it, because axios is
bundled into our declarations. The block still counts for a program that has
axios itself, so it is published as before: the plugin gives it a name that
resolves to nothing before the declaration bundler reads it, and names it
`axios` again in the output. `npm run test:packed` fails when the block is gone.

### 2.4 The one ES module build and how `require` loads it

tsup's `dist/index.mjs` threw `Dynamic require of "util" is not supported`
on import (unnoticed; all known consumers used CJS). tsdown's ESM output
imports cleanly, and since 5.0.0 it is the only build: Node.js 22.12 and later
`require()` an ES module without a flag, so the CommonJS bundle (and its second
copy of `state` and `FrodoError`, and 20 MB of package size) is gone. The
surface is a namespace — there is no `default` export; import named members.

What makes `require()` behave like the old CommonJS build:

- The post-build step appends a fourth export, `'module.exports'`, to
  `dist/index.mjs`: a plain mutable object `{ FrodoError, frodo, state }` built
  from the local names of the bundle's own export list (it refuses to run unless
  the bundle exports each of the three names exactly once, and it refuses a bundle
  whose export list already exports `module.exports`). Node.js returns it
  from `require()` instead of the sealed, null-prototype namespace object, so
  `lib.hasOwnProperty('frodo')`, `String(lib)` and assigning a top-level member
  keep working. `import` callers see it as a fourth key. It is an
  interoperability slot, not a capability. It is in the JavaScript only: the
  source of the root (`src/index.ts`) and the declarations do not have it,
  because a declaration file that names a string export cannot be parsed by
  TypeScript before 5.6 (measured with TypeScript 5.4.5 and 5.5.4). The build fails when
  a declaration file names it, and `npm run test:packed` checks the declarations
  and the JavaScript.
- `exports` gives `import` and `require` each their own `types` entry
  (`index.d.mts` and `index.d.cts`); without the `.d.cts`, TypeScript under
  `node16` fails on every version tested.
- The post-build step also hardens `createRequire(import.meta.url)` so that an esbuild
  bundle of a CommonJS program, where `import.meta.url` is undefined, still starts.
- `engines.node` is `>=22.12` and `.nvmrc` names 22.12.0. Older versions get
  Node's own `ERR_REQUIRE_ESM`.

`npm run test:packed` (also run by `npm test` as `src/packedPackage.test.ts`,
after a build) packs the tree, installs the tarball offline into a scratch
folder and checks the tarball, `require`, `import`, a login round trip against a
loopback fake AM, TypeScript under five module resolutions and an esbuild bundle.
Not covered by it (they need the network, so they belong to the pipeline): the
oldest Node.js, other TypeScript versions and a Jest canary.
What breaks for consumers is in [MIGRATION.md](MIGRATION.md).

---

## 3. TypeScript

- Lib: `5.9` (exact pin; PR #668). CLI aligned to `^5.9.3`.
- Policy: stay on 5.9.x. Do **not** adopt TS 6/7 until `typedoc` (≤6.0),
  `typescript-eslint` (<6.1) and `ts-jest` (<7) accept them.
- `npm run build` = `generate-help && tsdown && postbuild-dist && clean-types && generate-types`:
  help data first (it feeds the bundle), then the bundle, the post-build step
  for `dist/`, then the tsc `types/` tree. `generate-types` = `tsc` (deliberately unchanged from the
  pre-tsdown emitter — the public type surface is byte-compatible) followed
  by `scripts/deprecate-types-subpath.cjs`, which stamps the formal
  `@deprecated` banner for the `./types/*` subpath onto every generated
  declaration file (idempotent).

### 3.1 Type surface (post #687, 4.12.0)

- `src/index.ts` carries ~230 lines of explicit `export type {...} from
'./module'` blocks re-exporting the 120 data-model type names consumers
  (frodo-cli) actually import. Before #687, those names were
  declared-but-unexported in `dist/index.d.mts` (then still `index.d.ts`; TS2459 for deep-import
  consumers).
- The `./types/*` exports subpath (restored in #685 after the #676 allowlist
  dropped it) is DEPRECATED: it only resolves under `moduleResolution:
node` (node10), which TypeScript 6 deprecates and 7 removes. Consumers
  should import from the root entry. Removal is planned for a future
  major (5.0.0 stable notes carry the deprecation).
- Known d.ts imperatives for 5.0.0 cleanup: `dist/index.d.mts` line 1
  `import { Reader } from "properties-reader"` is unresolvable for
  external consumers (properties-reader is a devDependency), and the d.ts
  maps point at unpublished `src/` paths. Two TS2411 index-signature
  errors (sessionToken, installedVersion) are pre-existing.

---

## 4. Tests: jest 30 + Polly

- jest 30.x, `--experimental-vm-modules` (ESM-mode TS via ts-jest).
- jest 30.5 exposed a real circular import (`FrodoLib` ↔ `SecretsOps`) that
  crashed module init under ESM — fixed in #670 with a dynamic import.
- Recording: `test:record` / `test:record_noauth` (Polly replay/record
  modes, cassettes in `test/`).
- jose 6 specifics baked into tests: `importJWK(..., { extractable: true })`
  for private keys, `createLocalJWKSet` for JWKS kid selection,
  `importPKCS8` for the amster PEM flow.
- `@peculiar/x509` requires `reflect-metadata` imported first (tsyringe) —
  test suites that build certificates import it explicitly.
- Full suite: 153 suites / 2,404 tests / 888 snapshots (~3 min) after the v5 deprecation-removal sweep — counts drift with API surface, so treat them as indicative.
- Keep-alive and a proxy for an HTTP target (2026-11, #985): outbound
  connections are kept alive (`FRODO_NO_KEEPALIVE=1` turns that off), with one
  exception. A request for an `http:` target that goes through a proxy opens
  its own connection to the proxy. `http-proxy-agent`
  puts the absolute URL into the request line and the credentials into
  `Proxy-Authorization` when it opens a connection and not when a request
  reuses one, so the second request on a kept-alive connection reached the
  proxy as `GET /path` without credentials and was answered with 400 or 407
  (still so in `http-proxy-agent` 9). `getHttpAgent()` in `src/api/BaseApi.ts`
  therefore turns keep-alive off for the agents that are made for
  proxies and keeps it for the agent that serves requests which go straight to
  their target (no proxy variable, or a host in `NO_PROXY`). An `https:` target
  is not affected: the proxy only carries the bytes of a CONNECT tunnel, and the
  tunnel is reused as a whole. `src/api/BaseApi.proxy.test.ts` pins both.
- Proxy support (2026-11, #982): every request goes through the `ProxyAgent`
  of `src/utils/ProxyAgentUtils.ts` (`getHttpAgent()` / `getHttpsAgent()` in
  `src/api/BaseApi.ts`), which reads `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`
  and `NO_PROXY` (lower case first, with `proxy-from-env`) when the request is
  sent and hands the connection to `http-proxy-agent`, `https-proxy-agent` or
  `socks-proxy-agent`. A PAC setting (`pac+...`) is refused. Recorded tests
  replay from disk and never open a socket, so running the suite through a
  proxy tested almost nothing. It is guarded instead by `npm run test:proxy`:
  the files named in that script, among them `src/api/BaseApi.proxy.test.ts` (an in-process CONNECT and
  forward proxy and loopback targets: CONNECT, `NO_PROXY`, proxy credentials,
  an unreachable proxy, an HTTP target, tunnel reuse, variables read at request
  time), `src/api/BaseApi.proxyFailure.test.ts` (a proxy that refuses the
  tunnel, closes the connection or cannot be reached, and the failures that are
  not the proxy's) and a live probe (`src/api/BaseApi.proxy.live.test.ts`, off unless
  `FRODO_PROXY_LIVE=1`, fails without `HTTPS_PROXY` and `FRODO_HOST`; it sends
  the request without the proxy first and sends it through the proxy only if
  the tenant answered 2xx, otherwise it warns and skips that request, so a
  tenant outage does not fail a pull request; the decision is
  `src/test/utils/ProxyProbe.ts`). A jest setup
  file, `test/jest-no-ambient-proxy.setup.js` (`setupFiles` in
  `jest.config.js`), removes the proxy variables before each test file and sets
  `NO_PROXY=127.0.0.1,localhost,::1`, so `npm test` passes behind a corporate
  proxy too; a test of the proxy support sets its own variables. The CI step
  `Proxy Tests` runs `npm run test:proxy` with the squid container and
  `FRODO_PROXY_LIVE=1`. Rules: `decisions/0017`.
- Proxy failures (2026-11, #986): a request that fails because of its proxy (it
  refused the tunnel or the credentials, closed the connection, refused the
  connection, or could not be reached) carries `proxyFailure` on its error: the
  proxy (protocol, host and port, never credentials), what it did, whether the
  target was HTTP or HTTPS, and a stable `FrodoError.code` (`PROXY_*`, listed in
  `FRODO_ERROR_CODES`). The `FrodoError` that wraps the request's error has the
  code, and `getCombinedMessage()` prints the facts. The decision that a proxy
  was used for the request is the one the proxy agent made for it
  (the `ProxyAgent` of `src/utils/ProxyAgentUtils.ts` records it with
  `noteProxyDecision()` of `src/utils/ProxyFailureUtils.ts`, handing over the
  proxy URL without its user info; the variables and `NO_PROXY` are read by the
  agent and nowhere else). Only failures that
  are certain to be the proxy's are named; anything after a `200` to CONNECT, on
  a reused tunnel, or on a target that is on `NO_PROXY` is not. The advice
  (check the proxy variables) is the caller's, core 0001.
- NOTE (2026-10): the Polly stack is unmaintained (2023). A nock/MSW spike
  (2026-10-03) proved replay fidelity on the gnarliest recording (425/425
  exact via a ~60-line HAR converter) but found deep Polly coupling in the
  record-mode harness (`SetupPollyForFrodoLib.ts` per-host routing, shared
  auth cassette, 28 directives); migration DEFERRED — revisit when Node 28
  or a real breakage forces it.
- Dev-tree security pins (2026-10, #679): `qs` bumped to ^6.16.0 (direct
  devDep). Keep npm `overrides` root-level — nested scoped overrides produce
  locks that `npm ci` on npm 10 rejects.

---

## 5. Lint and format (since 2026-10)

**ESLint 10** with native flat config in `eslint.config.js`
(`typescript-eslint` 8.x, no `FlatCompat` — 10 has no compat layer).
Plugins: `@typescript-eslint` (type-checked rules on `src/**/*.ts` via
`parserOptions.project`), `eslint-plugin-import-x` (successor of the
unmaintained `eslint-plugin-import`). `@eslint/js` recommended as the base.

**Prettier owns import order.** `@ianvs/prettier-plugin-sort-imports` runs as
a Prettier plugin (`plugins` in `.prettierrc`), with
`importOrder: ["^node:", "<BUILTIN_MODULES>", "<THIRD_PARTY_MODULES>", "^[./]"]`.
ESLint no longer checks import order (`import-x/first`, `import-x/no-duplicates`
and `import-x/newline-after-import` are the only import rules) — the sorter
and the linter can no longer disagree. Note: in plugin ≥4.7 the old
`importOrderSeparation` / `importOrderSortSpecifiers` options no longer exist;
group separation and specifier sorting are always on.

**Removed plugins**: `eslint-plugin-prettier` (running Prettier as an ESLint
rule made lint slow and turned formatting errors into lint errors),
`eslint-plugin-simple-import-sort`, `eslint-plugin-jest`, `eslint-plugin-import`,
and the standalone `@typescript-eslint/eslint-plugin`/`parser` packages
(`typescript-eslint` provides them). Prettier is pinned exactly — a minor
bump reformats dozens of files.

**Scripts**: `npm run fix` = `eslint --fix && prettier --write "src/**/*.ts"`
(prettier last, so it wins), `npm run check` = `eslint && prettier --check`,
and `lint` / `lint:fix` alias them. CI runs `npm run check`.

**ESLint 10 findings fixed in the migration** (~25): dead initializers on
`let` declarations (`no-useless-assignment`), `preserve-caught-error`
(rethrown errors now carry `{ cause }`), and unused eslint-disable
directives.

---

## 6. npm package contents

`files` allowlist (2026-10): `dist` (five files since 5.0.0: `index.mjs`,
`index.d.mts`, `index.d.cts` and two maps), LICENSE, README, CHANGELOG and
THIRD-PARTY-NOTICES.txt (name, version and licence text of every package whose
code is in `dist/`, written by `npm run build`) —
13 files instead of 450 when the list was made (`types/`, the deprecated
`./types/*` deep-import tree, was added to `files` later, so the tarball holds it
today). `scripts/patch-axios-types.cjs` was in the list as the `postinstall`
hook and left it when the hook became `prepare` (section 2.3): a consumer's
install runs no script of this package. Dropped from the tarball: `examples/`
with their lockfiles, scripts not needed at install, `RECORD_REPLAY.md`,
`CONTRIBUTE.md`. Consumers resolve `dist/index.d.mts` (or `index.d.cts` for
`require`) via the exports map. Verified (and since 5.0.0 by
`npm run test:packed` on every change): the packed tarball installs offline and
loads with `require` and `import`, its `package.json` has no `preinstall`,
`install` or `postinstall` script and it holds no `scripts/` folder.

---

## 7. CI/CD pipeline (summary; details in PIPELINE.md)

`pipeline.yml` — PRs and pushes validate; releases are manual
`workflow_dispatch` (prerelease/premajor/patch/minor/major, dry-run
supported; `ci-only`, the default, validates without a release). `premajor` (added #688) starts/continues an X.0.0-1 prerelease
train for the next major — the action maps it to `is_prerelease=true` +
`publish_tag=next`, so the dual-release block, GitHub release prerelease
flag, and changelog action all handle it without further gating.

Jobs: Build (deep checkout with tags, version bump, build + typedoc into
`build.zip`) → Test (Node 22/24/26 + cross-platform credential-file
permission tests; consumes `build.zip`) → npm trusted publish (dual
publish: prerelease to `next`, stable to `latest`) → Release (changelog,
tag, GitHub release) → Doc (Pages).

**Branch protection**: ruleset `main-branch-protection` requires `Build`,
`Test gate`, `Cross-Platform gate` and `Records integrity`. The `Test gate`
and `Cross-Platform gate` jobs are stable-named aggregators over the matrices
and jobs behind them (the name of a matrix leg carries its Node version or
operating system), so Node changes never touch the ruleset. `Cross-Platform
gate` passes when Linux, Windows and at least one of the two macOS jobs (arm64
`macos-latest`, Intel `macos-15-intel`) passed and the other one got no runner
or passed too; a macOS job that failed its tests keeps it red.
`github-actions[bot]` cannot be a ruleset bypass actor (only org-owned apps / repository roles); GITHUB_TOKEN
pushes attribute to the dispatching user, so the admin-role bypass covers
release bot commits.

**paths-ignore**: deliberately absent from `pull_request` triggers — a PR
whose required checks never run could never merge. Docs-only and guidance-only
PRs skip the long test matrix through the `Detect code changes` job instead
(`.github/scripts/classify-changes.sh`), and a fast `Validate guidance` job
still runs the tests that validate decision records, skills and the root
Markdown files; `Test gate` waits for it. Details in
[PIPELINE.md](PIPELINE.md).

The `push` trigger keeps its own `paths-ignore`: besides documentation and
`pipeline.yml` it lists the Issue Concierge's files (pin, `.github/issue-concierge/`,
`.github/aw/`, `.github/scripts/*.mjs`, `.github/workflows/*.yml` and `*.md`),
the Record Keeper's pin and kit (`.github/record-keeper.yml`,
`.github/record-keeper/`), `.claude/rules/` and the pull request templates,
because a push is always code and would otherwise rerun everything after an
update pull request that skipped it.

**concurrency**: one workflow-level block cancels a run in progress when a newer
run starts for the same pull request or the same push target (`main`); a manual
run (`workflow_dispatch`, the release) is never cancelled, has a group of manual
runs only, and a second manual run on the same branch waits behind the running
one (new: before, two ran side by side). Details in [PIPELINE.md](PIPELINE.md).

---

## 8. Dependency automation

- Policy: [core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)
  (supersedes core 0011). A version update is proposed only 7 days after its
  release; packages that shipped code imports (bundled into `dist/`) and the
  bundler (`tsdown`) arrive one pull request each and a person merges them;
  only the named tooling list merges without a person, and only when every
  lockfile version it adds is 7 days old. GitHub Actions updates are never
  auto-merged.
- `lockfile-refresh.yml` (weekly, and by hand) moves the lockfile within the
  declared ranges, with versions at least 7 days old, in one pull request that
  a person merges; its checks get no secret and a token that only reads
  (`PIPELINE.md`, "Lockfile refresh").
- `dependabot.yml`: weekly npm + github-actions; `cooldown` of 7 days (security
  updates are not delayed; our own `gearsnlevers/*` actions are excluded); the
  npm group `tooling` is a named list of packages that do not end up in what we
  ship (minor and patch); every other package, the manual set
  (prettier/typescript/eslint and their plugins: Prettier minors reformat code,
  TS/ESLint majors need coordinated config work) and anything not listed is a
  pull request of its own; TS majors ignored. `github/gh-aw-actions/setup` is
  ignored: it is pinned inside the Issue Concierge's generated `*.lock.yml`
  files, which a Concierge release moves by recompiling them.
- `dependabot-auto-merge.yml` calls the shared action
  [gearsnlevers/dependabot-auto-merge-action](https://github.com/gearsnlevers/dependabot-auto-merge-action)
  (the same one frodo-cli uses, pinned by its full commit SHA with the version as
  a comment) for Dependabot pull requests and in a daily sweep: it arms
  `gh pr merge --auto --squash` only for patch/minor updates of the group
  `tooling` whose every lockfile version is at least 7 days old (npm
  registry); majors, the manual set, bundled packages and GitHub Actions stay
  manual. (Dependabot "rules" in settings only triage alerts.) The action reads
  the tooling list from `dependabot.yml` on the default branch and checks out
  nothing; the job does not run for the Dependabot pull requests that move the
  pin (branches `dependabot/github_actions/`), so that a new, unread version of
  the action never runs with the write token before a person has read it.
  The tests `src/dependabotPolicy.unit.test.ts` and
  `src/dependabotWorkflow.unit.test.ts` run in `Validate guidance` whenever one
  of the two policy files (`dependabot.yml`, the workflow) changes.
  **A new version of the action** arrives as a Dependabot pull request for
  GitHub Actions (our own actions are not delayed by the cooldown); a person
  reads what changed in the action, merges it, and then starts the workflow by
  hand with the dry run on (`gh workflow run dependabot-auto-merge.yml -f
  dry-run=true`), reads the verdicts in the log, and only then lets the next
  Dependabot pull request through.
- `shipped-dependencies.yml` (daily, and by hand) lists what `dist/` holds of
  other people's code and keeps the advisories for it in one issue; it blocks
  nothing (`PIPELINE.md`, "Shipped dependencies").
- Known GitHub quirk (hit 3× on 2026-10-03): mergeability lags behind green
  check-runs — combined commit status `pending` with 0 statuses,
  `mergeStateStatus` BLOCKED/UNKNOWN despite all-success check-runs. Wait
  and retry; admin merge is legitimate once all-green is verified via the
  check-runs API.

---

## 9. Maintenance history (what changed when)

| Date       | Change                                                                                                                                                                                                                                                              | PR              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 2026-10-02 | Dependabot configs fixed (were empty template); security updates + secret scanning on                                                                                                                                                                               | #653            |
| 2026-10-02 | esprima→acorn, jwk-to-pem→node:crypto, replaceall→String.replaceAll, dead deps removed                                                                                                                                                                              | #671            |
| 2026-10-02 | node-jose→jose; tsup sucrase workaround                                                                                                                                                                                                                             | #672            |
| 2026-10-02 | node-forge→@peculiar/x509                                                                                                                                                                                                                                           | #673            |
| 2026-10-03 | FrodoLib↔SecretsOps circular import fixed (unblocks jest 30.5)                                                                                                                                                                                                      | #670            |
| 2026-10-03 | paths-ignore removed from PR trigger; Test gate added                                                                                                                                                                                                               | #669            |
| 2026-10-03 | tsup→tsdown + axios dts postinstall patch                                                                                                                                                                                                                           | #674            |
| 2026-10-03 | Branch protection ruleset active                                                                                                                                                                                                                                    | (repo settings) |
| 2026-10-03 | Dependabot auto-merge workflow                                                                                                                                                                                                                                      | #675            |
| 2026-10-03 | TypeScript 5.8→5.9                                                                                                                                                                                                                                                  | #668            |
| 2026-10-03 | npm `files` allowlist                                                                                                                                                                                                                                               | this PR         |
| 2026-10-03 | ESLint 9→10 (native flat config), Prettier-owns-imports via `@ianvs/prettier-plugin-sort-imports`; `eslint-plugin-prettier`, `simple-import-sort`, `jest`, `import` plugins removed; scripts `fix`/`check`; ~25 dead initializers + 1 `preserve-caught-error` fixed | this PR         |
| 2026-10-04 | Dev-tree security pins: `qs` →^6.16.0, root-level override `basic-ftp` →6.2.1 (no upstream fix in the get-uri chain)                                                                                                                                                | #679            |
| 2026-10-04 | Release job pushes via org-wide `FRODO_CI_PAT` (fine-grained PAT, org secret, selected-repo visibility) — required status checks reject `github-actions[bot]` pushes; PAT-as-repo-admin rides the ruleset bypass                                                    | #684            |
| 2026-10-05 | Root type exports: `src/index.ts` re-exports all 120 cli-consumed data-model type names from the root entry; `./types/*` subpath deprecated (node10-resolution only, dies in TS 7) — removal planned for a future major                                             | #687            |
| 2026-10-05 | `premajor` release-type option in pipeline dispatch (X.0.0-1 train for the next major; first exercised by the 5.0.0-1 release)                                                                                                                                      | #688            |
| 2026-10-10 | Dependency-placement rule documented (§2.2): shipped-code imports go in `devDependencies` (inlined; tsup `noExternal`/tsdown `deps.alwaysBundle` are the force-inline escape hatches, never needed here) and `dependencies` stays empty — zero-dep design, empty audit surface. Confirmed as convention when cli #772 hit the inverse trap (`@inquirer/*` as dependencies → tsdown externalized → SEA `ERR_UNKNOWN_BUILTIN_MODULE`)                                                                                                   | cli #772 (doc)  |
| 2026-10-24 | Code filter moved into `.github/scripts/classify-changes.sh`; records, skills and instruction files count as non-code and a fast `Validate guidance` job (gated into `Test gate`) validates them                                                                                                                                                                                                                                                                                                                                      | this PR         |
| 2026-10-30 | `npm-release` starts with a step that fails the run when the dispatched branch has moved, before anything is published (a merge during the tests had left 5.0.0-18 on npm without its version commit, tag and GitHub release); recovery of a half-finished release documented in `PIPELINE.md`                                                                                                                                                                                                                                        | —               |
| 2026-10-30 | `Security Audit` in the Build job is check only (`npm audit --audit-level critical`): `npm audit fix` there rewrote `package-lock.json` in the build artifact, the Release job committed it, and the locked version of a dependency flipped between versions from release to release                                                                                                                                                                                                                                                  | —               |
| 2026-11-01 | The `push` trigger of `pipeline.yml` ignores the Issue Concierge's files (pin, `.github/issue-concierge/`, `.github/aw/`, `.github/scripts/*.mjs`, `.github/workflows/*.yml` and `*.md`): an update pull request was non-code and skipped the tests, but its merge started the whole pipeline (in frodo-cli that run also failed in the live tenant smoke test on a frodo-dev outage and turned `main` red); the patterns also cover the core records drift check, whose pull request still runs `Validate guidance`; `src/pipelineWorkflow.test.ts` pins the list against the classifier | — |
| 2026-11-01 | `workflow_dispatch` of `pipeline.yml` gets the release type `ci-only`, the new default: the validation of a push to `main` (build, tests, cross-platform tests) without the version bump, the preflight or any release job, so a full CI run can be started by hand for a change the classifier skipped or for `main`, and a dispatch that names no type publishes nothing. Every dispatch-only job and step skips on `ci-only`; the release skill passes its type explicitly. | — |
| 2026-11-01 | The `push` trigger of `pipeline.yml` ignores the rest of what the classifier calls non-code (the Markdown files of the root such as `AGENTS.md` and `CLAUDE.md`, `LICENSE`, `decisions/`, `.claude/skills/`, `.github/instructions/`, `.github/ISSUE_TEMPLATE/`, `CODEOWNERS`, `dependabot.yml`, `copilot-instructions.md`): a merge of a pull request that changed only these started the whole pipeline for files no test builds. Guidance files are in it too, as `PIPELINE.md` and `CONTRIBUTE.md` already were; their pull request ran `Validate guidance`. `src/pipelineWorkflow.test.ts` pins the list against the classifier | — |
| 2026-11-10 | The `Proxy Tests` step of the `Test` job runs `npm run test:proxy` (the named proxy tests and a live probe through the squid container, `FRODO_PROXY_LIVE=1`, which warns and skips the request through the proxy while the tenant does not answer 2xx without it) instead of the whole suite a second time; a jest setup file hides the proxy variables of the machine from every test file, which fixes 11 suites that failed behind a dead proxy; `src/pipelineWorkflow.test.ts` pins the step; decision `0017` | #982            |
| 2026-11-14 | Dependabot policy (core `0023`): 7-day cooldown, bundled packages and the bundler one pull request each, only the named `tooling` group auto-merges and only for lockfile versions 7 days old, GitHub Actions never; the three policy files (`.github/dependabot.yml`, `.github/workflows/dependabot-auto-merge.yml`, `scripts/dependabot-auto-merge.mjs`) count as guidance and their two tests run in `Validate guidance` | #1091, #1092, this PR |
| 2026-11-15 | The decision of the Dependabot auto-merge moves out of this repository: `dependabot-auto-merge.yml` calls the shared action [gearsnlevers/dependabot-auto-merge-action](https://github.com/gearsnlevers/dependabot-auto-merge-action) (v1.0.0, pinned by its full commit SHA, also used by frodo-cli); `scripts/dependabot-auto-merge.mjs` and its test are deleted; `src/dependabotWorkflow.unit.test.ts` pins the properties of the workflow, and the guidance job runs it and `src/dependabotPolicy.unit.test.ts`; the job skips the Dependabot pull requests that move the pin; the manual run has a `dry-run` input; a security update of a tooling package is armed after the age test, as core `0023` says (the own script refused it, the action does not) | #1093 (this PR) |
| 2026-11-21 | One ES module build (`dist/index.mjs`, `index.d.mts` and a copy `index.d.cts`) instead of a CommonJS and an ES module build: `require()` loads it on Node.js 22.12 or later, `engines` and `.nvmrc` follow, `scripts/postbuild-dist.cjs` finishes `dist/` and adds a plain `'module.exports'` export to the JavaScript (not to the source or the declarations) so that `require` keeps its shape, `npm run test:packed` tests the packed tarball; the pipeline jobs for the oldest Node.js, other TypeScript versions and a Jest canary are proposed to the maintainers |
| 2026-11-21 | The axios dts patch is the `prepare` script instead of `postinstall`, and `scripts/patch-axios-types.cjs` leaves the `files` list: a consumer install runs and lists no script of the package (npm 12 printed "install scripts blocked" for it); `npm ci` still patches, after `npm ci --ignore-scripts` run the script by hand (§2.3). The `test:packed` tarball check fails on an install script |
| 2026-11-22 | The Polly setup is imported on demand (`src/api/BaseApi.ts`, only with `FRODO_MOCK` set) and stays inside `dist/index.mjs` (`outputOptions.codeSplitting: false`): `require()` of the package is about 14% faster, no longer prints the localStorage warning of Node.js 26 and no longer replaces `fs.close` and `fs.closeSync` (graceful-fs) at load; packed checks T10 (lazy) and T11 (record and replay round trip) added | #1137           |
| 2026-11-23 | The rule files of Claude Code in `.claude/rules/` are generated from `.github/instructions/` by `scripts/generate-claude-rules.mjs` (core 0026), and `src/claudeRules.test.ts` compares them; the `Validate guidance` job lists it (one added path in `pipeline.yml`). `.claude/rules/` is on neither list of the classifier, so a pull request that changes it runs the whole matrix. Required checks unchanged | — |
| 2026-12-18 | `pipeline.yml` gets a workflow-level `concurrency` block: a newer run for the same pull request or for `main` cancels the run in progress (full test cycles for outdated commits no longer pile up; superseded `main` runs no longer have to be cancelled by hand), while a manual run (`workflow_dispatch`: the release, `ci-only`) is never cancelled and has a group of manual runs only, so a second manual run on the same branch waits behind the running one (before, two ran side by side). `src/pipelineWorkflow.test.ts` evaluates the group and the cancel expression for each event. Required checks unchanged | this PR |
| 2026-12-18 | The classifier counts more files as non-code: `.claude/rules/`, the pull request templates (`.github/PULL_REQUEST_TEMPLATE/`, `.github/PULL_REQUEST_TEMPLATE.md`, `.github/pull_request_template.md`) and the Record Keeper's pin and kit (`.github/record-keeper.yml`, `.github/record-keeper/`); `.claude/rules/` and `.github/record-keeper/` also start the `Validate guidance` job (`src/claudeRules.test.ts` and `src/decisionRecords.test.ts` read them), and the `push` trigger ignores them. `.gitattributes` stays code (`src/test/golden/** -text`), and so does `.github/README.md` (`src/claudeRules.test.ts` checks that the file a rule links to exists). `PIPELINE.md` names the four required checks of the ruleset (`Cross-Platform gate` and `Records integrity` were missing or stale). Required checks unchanged | this PR |
| 2026-12-22 | The cross-platform tests run as three jobs instead of one matrix: Linux and Windows stay a matrix, and macOS is two jobs of its own, an arm64 job (`macos-latest`) and an Intel job (`macos-15-intel`), with the same steps. `Cross-Platform gate` passes when Linux, Windows and at least one macOS job passed and the other macOS job passed or got no runner (cancelled or abandoned); a macOS job that fails its tests keeps the gate red, and nothing has `continue-on-error`. Reason: a shortage of macOS arm64 runners at GitHub cancelled seven of nine macOS jobs on 2026-12-22 after 15 minutes in the queue, and that turned the gate red and blocked the release. `npm-release`, `release` and `doc` decide by the results of the jobs they need instead of the implicit `success()`, because GitHub skips a job whose chain of `needs` holds a failed job. Required checks unchanged | this PR |
| 2026-12-24 | Override `basic-ftp` 6.2.1 →^6.2.6 (GHSA-5pm8-86m8-9m6r, GHSA-r4jh-29pc-gfqr; the package is bundled into `dist/`, and the exact pin kept Dependabot from fixing it) | this PR |
| 2026-12-24 | PAC proxy scripts dropped: `proxy-agent` is replaced by the library's own `ProxyAgent` over `http-proxy-agent`, `https-proxy-agent`, `socks-proxy-agent` and `proxy-from-env`, so the PAC packages (`basic-ftp` among them) leave the dependency tree and `dist/`, and the `basic-ftp` override goes with them | this PR |
| 2026-12-24 | The published package gets `LICENSE`, `README.md` and `CHANGELOG.md` back (missing since 1.0.1-1: `npm-release` publishes the content of `build.zip`, and the zip line did not hold them); `npm-release` refuses to publish without them, and `src/pipelineWorkflow.test.ts` compares the zip line with the `files` of `package.json` | this PR |
| 2026-12-24 | The package holds `THIRD-PARTY-NOTICES.txt`, the licence notices of the code that is bundled into `dist/`, generated by `npm run build` from the shipped list (`scripts/third-party-notices.mjs`) | this PR |
| 2026-12-24 | Record and replay leaves the published package: `@pollyjs/*` stay `devDependencies` but are no longer bundled (core `0038`); the setup loads them with `await import()` and a process that sets `FRODO_MOCK` without them is refused before any request; packed checks T9 (no static import), T10 and T11 (with the packages installed in the consumer) and the new T13 (refusal outside the repository) | this PR |
| 2026-12-28 | Every action in the workflows that this repository writes (`pipeline.yml`, `doc.yml`) is pinned by its full commit SHA with the version in a comment, our own `gearsnlevers/*` actions included, at the commits their tags named that day (`PIPELINE.md`, "Actions are pinned to commits") |
| planned    | Polly→nock — DEFERRED (deep record-harness coupling; revisit on Node 28 or real breakage)                                                                                                                                                                           | —               |
