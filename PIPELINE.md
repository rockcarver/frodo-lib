# Frodo Library Release Pipeline

The Frodo Library project uses an automated release pipeline defined in [../.github/workflows/pipeline.yml](../.github/workflows/pipeline.yml).

For the tools underneath the pipeline — bundler, the axios dts postinstall
patch, the TypeScript version policy, lint, and the maintenance history of
the build environment — see [BUILD-ENV.md](BUILD-ENV.md).

The pipeline diagram below is rendered by GitHub from the Mermaid source in
this file — it updates with the workflow itself and never goes stale like a
screenshot. (In renderers without Mermaid support, the same layout is
described in the job sections that follow.)

```mermaid
flowchart TD
    PR["PR to main<br/>or push to main"] --> CH["Detect code changes<br/>(classify-changes.sh)"]
    PR --> B["Build<br/>(version bump, build.zip)<br/>required check"]
    CH --> G["Validate guidance<br/>(records, skills, AGENTS.md,<br/>Dependabot policy)"]
    B --> T["Test (22 / 24 / 26)<br/>+ squid proxy leg<br/>(skipped when no code changed)"]
    B --> CP["Cross-Platform Tests<br/>Linux + Windows"]
    B --> CPA["Cross-Platform Tests<br/>macOS arm64 (macos-latest)"]
    B --> CPI["Cross-Platform Tests<br/>macOS Intel (macos-15-intel)"]
    T --> TG["Test gate<br/>required check"]
    G --> TG
    CP --> CPG["Cross-Platform gate<br/>required check<br/>(a macOS job without a runner is forgiven)"]
    CPA --> CPG
    CPI --> CPG

    subgraph RELPATH ["Release path (manual workflow_dispatch only)"]
        B2["Build"] --> NR["npm-release<br/>(trusted publish, dual publish)"]
        B2 --> R["Release<br/>(changelog, tag, GitHub release)"]
        NR --> R
        B2 --> DOC["Doc<br/>(typedoc to GitHub Pages)"]
        R --> DOC
    end
```

## Release Model

### Triggers

The workflow runs on:

- **Pull requests to `main`** — build + test validation. Release jobs are
  skipped.
- **Pushes to `main`** — build + test validation. No publishing, no release.
  A push that changes only files the classifier calls non-code (documentation,
  guidance files, `pipeline.yml`, the Issue Concierge's files) does not start
  the workflow (the `paths-ignore` of the push trigger, see "Detect code
  changes").
- **Manual `workflow_dispatch`** — with the default release type `ci-only`,
  the validation of a push to `main` and nothing else (see
  [Full CI by hand](#full-ci-by-hand)); with an explicit release type, the full
  release flow.

### Superseded runs

`pipeline.yml` has a `concurrency` block. A new run for a pull request cancels
the run still in progress for the same pull request, and a push to `main`
cancels the run still in progress for an earlier push to `main`, so full test
cycles for outdated commits do not pile up. The cancelled run for an earlier
commit of `main` is covered by the run for the newer commit, which contains it;
that earlier commit alone is never checked green by itself.

A manual run (`workflow_dispatch`, the release and `ci-only` alike) is never
cancelled by the block. Its group holds manual runs only: a push or a pull
request never shares it, so it cannot cancel a release. The group is the same
for every manual run on one branch, so a second manual run on that branch waits
behind the running one instead of running beside it, and a third replaces the
second while that one still waits. A replaced run never started, so nothing is
left half done; start it again when the first has finished. A `ci-only` run on
`main` therefore also queues behind a running release, and the reverse. Before
this block the workflow had none, so two manual runs on one branch ran side by
side; that no longer happens. Do not cancel a release run by hand either: it
can be left half done (see "The package is published but the `Release` job
failed").

### Full CI by hand

A pull request that changes no code skips the long test jobs, and a push that
changes only ignored files starts no run (see "Detect code changes"). To run
the whole validation anyway, for a pull request branch or for `main`, dispatch
the workflow with the release type `ci-only`, which is also the preselected
choice:

```console
gh workflow run pipeline.yml -R rockcarver/frodo-lib --ref <branch> -f release-type=ci-only -f dry-run=false
gh run list -R rockcarver/frodo-lib --workflow pipeline.yml --event workflow_dispatch --limit 1
```

The run does what a push to `main` does: Build, the Node 22, 24 and 26 tests,
the cross-platform tests and the gates. It never reaches the version bump, the
release preflight, `npm-release`, `Release` or `doc`: every job and step that
exists only for a dispatch skips when the type is `ci-only`, and
`src/pipelineWorkflow.test.ts` fails if one loses that guard. Because `ci-only`
is the default, a dispatch that does not name a release type publishes
nothing; the release skill always passes the type.

### Release Type Selection

Releases are explicit. Maintainers choose the release type from workflow input
(or `ci-only`, which releases nothing):

- `prerelease`
- `premajor` — starts (or continues) an `X.0.0-1` prerelease train for the next major
- `patch`
- `minor`
- `major`

There is no label-based or phrase-based bump logic in this pipeline.

### Dry Run Support

Manual runs include `dry-run`:

- `true`: computes versions and runs release logic without publishing, tagging, or creating GitHub releases
- `false`: performs the full release flow

A dry run needs a release type: with `ci-only` no release job runs, so there
is nothing to rehearse.

### Branch protection

The `main-branch-protection` ruleset requires four checks before anything
merges to `main`:

- `Build`
- `Test gate`
- `Cross-Platform gate` (the aggregator job of the cross-platform jobs; the
  jobs named `Cross-Platform Tests (Credential File Permissions)` are not
  required themselves, because their name carries the operating system or the
  runner label)
- `Records integrity` (its own workflow, `records-integrity.yml`)

Release bot commits to `main` (changelog/version/docs updates) are covered
by the ruleset's bypass: the Release job authenticates with the org-wide
`FRODO_CI_PAT` fine-grained token (repository admin identity), whose pushes
the admin bypass admits. The GitHub Actions app cannot be a bypass actor —
`GITHUB_TOKEN` pushes to `main` are rejected by the required status checks.

## Lockfile refresh (scheduled)

`lockfile-refresh.yml` is not part of the pipeline: it runs every week and by
hand. It moves `package-lock.json` to the newest versions that the ranges of
`package.json` allow and that are at least 7 days old, and opens one pull
request from the branch `automated/lockfile-refresh`, or updates it. Dependabot
moves only what `package.json` names, so a package further down the tree
otherwise stays where it is until something else moves it.

- `package.json` is not changed and nothing is forced. A version that came to
  `main` within the last 7 days is left as it is, so that it is not moved back.
  A new version that is younger than 7 days is never proposed. npm exempts a
  held package from the age limit by name, so it can take a young version where
  it resolves that name anew. The script then runs npm again with the limit
  applied to that package. The run fails when a young version is left, or
  when a held version would move without the exemption.
- The branch is pushed and the pull request opened with `FRODO_CI_PAT`, because
  what `GITHUB_TOKEN` pushes starts no checks. The token needs
  `Contents` and `Pull requests` (read and write). Only the job that runs no
  npm gets it.
- It is never merged automatically
  ([core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)).
- A commit of a person on the open pull request stops the updates of it until
  it is merged or closed.
- The pull request brings dependency versions that nobody has looked at yet,
  and its checks run them. Like those of a Dependabot pull request they get **no
  secret and a token that only reads**: no job of `pipeline.yml` that runs for a
  pull request refers to a secret, and `Build`, `Test` and the cross-platform
  jobs have `contents: read` and no `id-token` on every run.
  `src/pipelineWorkflow.test.ts` fails when that stops being true. Do not
  dispatch the pipeline on the branch: a dispatched run is not a pull request.

## Actions are pinned to commits

Every `uses:` in the workflows that this repository writes names the full commit
SHA of the action, with its version in a comment (`@<sha> # v1.2.3`), our own
`gearsnlevers/*` actions included: a tag can be moved to other code, and some of
these jobs can publish packages and write to the repository. Dependabot looks
weekly and proposes each new version as a pull request that moves the SHA and
the comment; a person merges it
([core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)).
Add a new action the same way. The pin covers the action itself, not what a
composite action uses inside. The Issue Concierge's and Record Keeper's files
are changed by their updaters, not here.

## Jobs

### Detect code changes

`Detect code changes` runs first on every event. For pull requests it lists the
changed files through the API (a renamed file under both names) and hands the
list to [`.github/scripts/classify-changes.sh`](.github/scripts/classify-changes.sh),
which prints two results:

- `code=false` only when **every** file is on the non-code list: root `*.md`,
  `docs/`, `LICENSE`, `decisions/`, `.claude/skills/`, `.claude/rules/`, and
  under `.github/` the issue templates, the pull request templates (the folder
  `PULL_REQUEST_TEMPLATE/` and the files `PULL_REQUEST_TEMPLATE.md` and
  `pull_request_template.md`), the Issue Concierge's folder `issue-concierge/`
  and pin `issue-concierge.yml`, `aw/`, `instructions/`, the Record Keeper's pin
  `record-keeper.yml` and kit folder `record-keeper/`, `scripts/`, every
  workflow file except `pipeline.yml`, `CODEOWNERS`, `dependabot.yml` and
  `copilot-instructions.md`. Anything else counts as code, including
  `package.json`, the lockfile, `scripts/`, `src/`, `.gitattributes` (its
  `src/test/golden/** -text` line decides how the golden files are checked out,
  and the classifier sees names, not lines), `.github/README.md`
  (`src/claudeRules.test.ts` checks that the file a rule links to exists),
  `pipeline.yml` and the classifier itself. API errors, more than 3000 changed
  files, a missing classifier, pushes, `workflow_dispatch` and release runs all
  resolve to `code=true`, so the filter can only ever skip work, never hide it.
- `guidance=true` when a file changed that a validation test reads (see
  [Validate guidance](#validate-guidance)): `decisions/`, `.claude/skills/`,
  `.claude/rules/`, `.github/instructions/`, the Record Keeper's kit folder
  `.github/record-keeper/`, the core records drift check
  (`.github/scripts/check-core-records-drift.mjs`) and its workflow, the
  Dependabot policy files (`.github/dependabot.yml` and
  `.github/workflows/dependabot-auto-merge.yml`), or any Markdown file in the
  repository root. It is independent of `code`: the config and the workflow are
  not code, so a pull request that changes only them runs the guidance job and
  skips the long matrix. The decision about a Dependabot pull request is made by
  a shared action that the workflow calls, not by a script of this repository.

The script is read from the commit the pull request **targets**, never from
the pull request itself: a change to the classifier is classified by the
version on `main`, which counts the script as code. The pull request that adds
or changes the script therefore always runs the full suite, and its fixture
test (`src/classifyChanges.test.ts`) runs in it. The job holds only
`contents: read` and `pull-requests: read`.

When `code=false`, `Test` and `Cross-Platform Tests` are skipped. `Build` still runs (it is a
required check and also lints and builds). Skipped required jobs count as
passing, and the gate job(s) accept a skip only when `code=false` and `Build`
succeeded. Filtering cannot use `paths-ignore` on the `pull_request` trigger,
because required checks would stay "expected" forever. The rules are decided in
[core 0012](decisions/core/0012-merging-is-gated-by-a-stable-set-of-required-checks.md)
and [core 0016](decisions/core/0016-changes-that-are-not-code-still-run-the-checks-that-validate-them.md);
the procedure for changing them is the skill
[change-the-ci-pipeline](.claude/skills/change-the-ci-pipeline/SKILL.md).

**The push trigger.** `Detect code changes` only looks at pull requests; a push
always counts as code. So a merge whose pull request skipped the tests would
start everything again. The `paths-ignore` of the push trigger (a pull request
cannot use it, see above) avoids that for the files the classifier calls
non-code:

- documentation: `docs/`, `README.md`, `CONTRIBUTE.md`, `PIPELINE.md`,
  `CODE_OF_CONDUCT.md`, and every other Markdown file in the repository root
  (`AGENTS.md`, `CLAUDE.md`, `BUILD-ENV.md`, ...);
- `LICENSE`, the decision records in `decisions/`, `.claude/skills/` and
  `.claude/rules/`;
- under `.github/`: `instructions/`, `ISSUE_TEMPLATE/`, the pull request
  templates (`PULL_REQUEST_TEMPLATE/`, `PULL_REQUEST_TEMPLATE.md`,
  `pull_request_template.md`), `CODEOWNERS`, `dependabot.yml`,
  `copilot-instructions.md`, and the Record Keeper's pin `record-keeper.yml`
  and kit folder `record-keeper/`;
- the Issue Concierge's files: its pin `.github/issue-concierge.yml`, its folder
  `.github/issue-concierge/`, `.github/aw/`, and the scripts
  (`.github/scripts/*.mjs`) and workflow definitions (`.github/workflows/*.yml`
  and `*.md`) it installs. Those patterns also cover this repository's own core
  records drift check (`check-core-records-drift.mjs`,
  `core-records-drift.yml`).

Most of these are guidance files that a test reads (`decisions/`, the Markdown
files of the root, `.claude/skills/`, `.claude/rules/`, `.github/instructions/`,
`.github/record-keeper/`, the drift check, `dependabot.yml` and the auto-merge
workflow). A pull request that changes them runs the fast `Validate guidance`
job; the push after the merge does not repeat it. `pipeline.yml` is on the list
too, although the classifier counts it as code: a pull request that changes it
runs everything, and the push after its merge does not. The classifier itself
(`classify-changes.sh`), `.gitattributes` and files in deeper folders (other
than a nested `README.md`) are not on the list: their push still runs
everything. `src/pipelineWorkflow.test.ts` checks that nothing is ignored on
push that the classifier counts as code. The list is allowed to be narrower than
the classifier's, never wider. To run everything for a push that was skipped,
see [Full CI by hand](#full-ci-by-hand).

### Validate guidance

`Validate guidance` runs when the classifier says `guidance=true`, also when
the long test matrix is skipped. It installs dependencies (no build) and runs
only the tests that validate files the filter treats as non-code:

- `src/agentSkills.test.ts`: every skill in `.claude/skills/`, the files and
  scripts it cites, `AGENTS.md`;
- `src/claudeRules.test.ts`: every file of `.claude/rules/` against the
  instruction file of `.github/instructions/` that it is generated from
  ([core 0026](decisions/core/0026-agent-guidance-has-one-source-and-per-tool-copies-are-generated-from-it.md)),
  and the size and the five laws of `AGENTS.md`. `.claude/rules/` is on both
  lists of the classifier (non-code and guidance), so a pull request that
  changes only it skips the matrix and runs this job;
- `src/decisionRecords.test.ts`: every record in `decisions/` and in
  `decisions/core/` (the core records, with their index), the Record Keeper's
  kit and settings in `.github/record-keeper/`, the weekly core records drift
  check and its workflow (`core-records-drift.yml`, which only reads and
  compares `decisions/core/` with frodo-cli's);
- `src/dependabotPolicy.unit.test.ts` and `src/dependabotWorkflow.unit.test.ts`:
  the part of the Dependabot policy of [core 0023](decisions/core/0023-dependency-updates-arrive-late-and-only-tooling-merges-without-a-person.md)
  that only this repository can check: the group `tooling` and the cooldown of
  `dependabot.yml` against the packages that shipped code imports (the first one
  also compares the group with the sourcemap of `dist/` when a build exists;
  this job has none, so that case is skipped here and runs in the full suite),
  and the properties of the auto-merge workflow that the policy relies on (the
  shared action pinned by its full commit SHA, the guard on the actor, the token
  only in the step that calls the action, nothing checked out or run, the dry
  run; the second one). The decision about a pull request is made by the action
  [gearsnlevers/dependabot-auto-merge-action](https://github.com/gearsnlevers/dependabot-auto-merge-action),
  which has its own tests;
- `src/index.test.ts`: the contributor guide the export guard points at.
- `src/mcp/skills/McpSkillFolders.unit.test.ts`: every folder of `src/mcp/skills/`
  against the check script and the capability ids of the library, and the
  digest that the contributor guide prints for the template of a skill.

A code change runs the same tests again in the full suite, so this job only
gives the answer sooner. `src/pipelineWorkflow.test.ts` fails when a test that
reads a guidance file is missing from the job's list; the path list it
implies is `GUIDANCE` in the classifier. A pull request that adds a new kind
of validated file adds its path to the classifier in the same pull request.
Known limit: a skill may cite any file in the repository, and a non-code pull
request that renames or deletes a cited file outside the guidance paths (for
example a workflow file) is only caught when the next code change runs the
full suite.

### Build

Build does the following:

- Uses deep checkout with tags (`fetch-depth: 0`, `fetch-tags: true`)
- Computes next version with `gearsnlevers/version-bump-action` (manual release runs)
- Updates manifests with `gearsnlevers/manifest-version-update-action` (manual release runs)
- Runs `npm run check` (ESLint 10 + Prettier, including import order) and a
  critical-level security audit (check only: it fails the build on a critical
  advisory and never rewrites the lockfile)
- Builds library + docs and uploads `build.zip`. The release jobs publish and
  commit what the zip holds, so its line names everything that `package.json`
  publishes (`src/pipelineWorkflow.test.ts` compares the two)

### Test

- **Test (22 / 24 / 26)**: on each supported Node version, with a squid proxy
  service container, two steps run tests:
  - `Direct Tests` runs the full jest suite (153 suites, 2,433 tests,
    927 snapshots) with `npm run test`. A jest setup file,
    `test/jest-no-ambient-proxy.setup.js`, hides the proxy variables of the
    machine from every test file, so the suite does not depend on a proxy.
    The step carries `continue-on-error` so that the proxy run and the log
    steps still happen; the last step of the job, `Fail when the direct tests
    failed`, makes a failed direct run fail the job.
  - `Proxy Tests` runs `npm run test:proxy`, not the suite a second time: the
    named set of proxy tests (the files listed in that script of
    `package.json`) with `HTTPS_PROXY` pointing at the squid container. The
    set holds the hermetic tests of the proxy support, which start a proxy of
    their own in the test process, and a live probe,
    `src/api/BaseApi.proxy.live.test.ts`, that `FRODO_PROXY_LIVE=1` switches
    on. It first sends an unauthenticated `GET <FRODO_HOST>/json/serverinfo/*`
    without the proxy. If the tenant answers 2xx, the same request through
    squid must answer 2xx too. If it does not (no answer, a timeout, a 5xx, a
    429, any other status), the probe warns in the log and as an annotation of
    the run and does not send the request through squid, so a tenant outage
    does not fail a pull request. A negative control with a dead proxy must
    fail whatever the tenant does. The probe never logs in and never writes,
    and it fails when `FRODO_HOST` or `HTTPS_PROXY` is not set. A pull request
    from a fork gets no repository variable, so the workflow leaves the probe
    off for it (`FRODO_PROXY_LIVE=0`); the rest of the set runs. A test in
    `BaseApi.proxy.test.ts` fails when the script no longer names the files of
    the set
    ([decision 0017](decisions/0017-proxy-support-is-guarded-by-a-short-named-set-of-tests.md)).
  - A failure of either run shows the jest exceptions log.
- **Cross-Platform Tests (Credential File Permissions)**: verifies the
  library creates credential files with restrictive permissions on Windows,
  macOS and Linux. It also runs the tests of the file locks and of the atomic
  rename of the credential files, which start real child processes. It is
  three jobs that run the same steps (`src/pipelineWorkflow.test.ts` compares
  them):
  - `Cross-Platform Tests (Credential File Permissions)`, a matrix of
    `ubuntu-latest` and `windows-latest`;
  - `Cross-Platform Tests (Credential File Permissions) (macos-latest)`, on
    macOS 26 with an arm64 processor;
  - `Cross-Platform Tests (Credential File Permissions) (macos-15-intel)`, on
    macOS 15 with an Intel processor.

  macOS is two jobs of its own, not two legs of the matrix, because the result
  of a matrix is one value for all its legs and the gate has to know which
  macOS job passed. The reason for two is a shortage of macOS arm64 runners at
  GitHub: a job that gets no runner is cancelled after 15 minutes in the queue,
  `timeout-minutes` does not change that, and on 2026-12-22 seven of nine macOS
  jobs of this repository ended that way (GitHub staff confirmed the shortage
  in
  [actions/runner-images#15291](https://github.com/actions/runner-images/issues/15291)
  and said that Intel jobs stall only occasionally, because the Intel runners
  are another pool). What the Intel job proves is what the
  tests check: file modes, locks and renames of the macOS file system and of
  Node's `fs` layer, which do not depend on the processor. It does not prove
  that the library runs on an arm64 processor, and it runs another macOS
  version than the arm64 job. The arm64 job stays, so a run where both get a
  runner checks both. The Intel label `macos-15-intel` goes out with the
  macOS 15 image on 2027-11-29 (deprecation announced for 2027-08-02); change
  the label then, or earlier if GitHub offers a longer-lived Intel label.

### Test gate

`Test gate` is a tiny aggregator job that runs after the `Test` matrix and
fails if **any** matrix leg failed. It exists because of how branch
protection works: the ruleset must name required checks exactly, and the
required-check name of a matrix job includes its matrix value
(`Test (22)`, `Test (24)` …). If the ruleset named those directly, every
Node version added or retired would require a ruleset edit. Instead the
ruleset requires the single, stable name `Test gate`, whose outcome is
derived from the whole matrix — so the Node version list can change freely
without ever touching repository settings.

The job uses `if: ${{ !cancelled() }}` so it still runs (and fails) when a
matrix leg is cancelled or skipped, which a plain `needs` alone would
silently accept. A skip is only accepted when `Detect code changes` reported
`code=false` and `Build` succeeded; otherwise the gate expects `success`.

`Test gate` also waits for `Validate guidance`: when the classifier asked for
it (`guidance=true`) the job must have succeeded, and when it did not, the job
must have been skipped. A skipped long matrix therefore never skips the
validation, and the required checks stay `Build`, `Test gate`,
`Cross-Platform gate` and `Records integrity`, so no ruleset change was needed.

### Cross-Platform gate

`Cross-Platform gate` is the required check for the three cross-platform jobs.
It runs after them (`if: ${{ !cancelled() }}`, like `Test gate`) and decides
from the result of each of the three jobs, with no `continue-on-error`
anywhere. The rule in plain words: **a real test failure on one architecture
keeps the gate red. Only a macOS runner that never started is forgiven**, and
only while the other macOS job succeeded; the job stays red in the run and the
gate prints a warning that names it.

A job that gets no runner within the 15 minutes of the queue shows as cancelled
in the checks of the pull request, but its result in `needs` is `abandoned`
(seen in the first run of the pull request that added this gate:
[run 51170122123](https://github.com/rockcarver/frodo-lib/actions/runs/51170122123)),
so `cancelled` and `abandoned` count as "got no runner". A macOS job that a
person cancelled by hand while it ran has the same result and is forgiven the
same way. When the classifier reported a code change:

| Linux + Windows | macOS arm64 | macOS Intel | Gate |
| --------------- | ----------- | ----------- | ---- |
| success | success | success | passes |
| success | success | cancelled or abandoned | passes, with a warning that names the Intel job |
| success | cancelled or abandoned | success | passes, with a warning that names the arm64 job |
| success | cancelled or abandoned | cancelled or abandoned | fails |
| success | failure | anything | fails, also when Intel succeeded |
| success | anything | failure | fails, also when arm64 succeeded |
| success | skipped | anything | fails |
| success | anything | skipped | fails |
| anything but success | anything | anything | fails |

A skipped macOS job, or a result the gate does not know, fails the gate too:
both macOS jobs start on the same condition and have the same needs, so a skip
of one of them alone means the workflow changed, not that a runner was
missing. When the classifier reported no code change, `Build` must have
succeeded and all three jobs must have been skipped, as before. The first line
of the log of the gate prints the result of every job.

### npm-release

`npm-release` runs for manual release executions on `main` and uses trusted publishing via `gearsnlevers/npm-trusted-publish-action`.
It needs `Build`, the `Test` matrix and `Cross-Platform gate`, and its `if`
asks for the result of each of them next to `!cancelled()` instead of the
implicit `success()`. GitHub skips a job when a job anywhere in its chain of
`needs` did not succeed, even if the jobs in between use `if: ${{ !cancelled() }}`
([`jobs.<job_id>.needs`](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idneeds)):
with the implicit condition, one macOS job that got no runner and that the gate
forgives would skip the release, and skipping `Release` after the package is on npm leaves a
half-done release. `Release` and `Doc` are written the same way, and
`src/pipelineWorkflow.test.ts` evaluates the three conditions.

For stable release types (`patch`, `minor`, `major`), it performs dual publish:

- Publishes companion prerelease `x.y.z-n` to `next`
- Publishes stable `x.y.z` to `latest`

For `prerelease`, it publishes to `next`.

The first step of `npm-release`, **Refuse to publish when the branch has
moved**, compares the head of the dispatched branch with the commit the run was
dispatched from and fails the run when they differ. The `Release` job commits
the version, the changelog and the docs on top of the dispatched commit and
pushes it. When the branch has moved since (a merge while the tests ran), that
push is rejected after the package is on npm, which refuses to publish a version
twice, and the release is left without its version commit, its tag and its
GitHub release. Failing before the publish leaves nothing to clean up: dispatch
again. A branch that cannot be read fails the step too. The step cannot cover a
merge in the minutes between it and the push of the release commit, so do not
merge into `main` while a release run is in progress.

`npm-release` has no checkout: it publishes the content of `build.zip`. Before
it publishes, **Refuse to publish a package without its documents and
notices** lists what `npm pack` would put in the tarball and fails the run
when `LICENSE`, `README.md`, `CHANGELOG.md` or `THIRD-PARTY-NOTICES.txt` is not
in it. Nothing is published then, and a fix of the zip line is followed by a new
dispatch. `npm run build` writes the notices file
(`scripts/third-party-notices.mjs`); when it cannot, the build passes with a
warning and this check is what stops the release. The
changelog in the package is the one of the commit the run was dispatched from:
the entry of the version being published is written afterwards, by `Release`.

### Release

Release job (needs build + npm-release):

- Generates and promotes changelog content with `gearsnlevers/ai-changelog-action`
- Commits changelog/version/docs changes to `main` (pushed as the
  `FRODO_CI_PAT` identity — the repository admin the ruleset's bypass
  covers; a plain `GITHUB_TOKEN` push would be rejected by the required
  status checks, since the Actions app cannot be a bypass actor)
- Creates and pushes tag with duplicate-tag safety checks
- Publishes GitHub release (unless `dry-run`)

GitHub release assets currently include:

- [../CHANGELOG.md](../CHANGELOG.md)
- [../LICENSE](../LICENSE)
- `Release.txt`

### Doc

Doc deployment runs after successful manual releases (and not in dry-run
mode) and publishes the typedoc output to GitHub Pages.

## Shipped dependencies (scheduled)

`shipped-dependencies.yml` is not part of the pipeline: it runs every day and by
hand, never for a pull request, a push or a release, and blocks none of them.
It builds `main`, lists the third party packages whose code is in `dist/` (read
from its source maps, so a `devDependency` that is bundled counts and tooling
does not), and asks https://osv.dev about those versions. Only public package
names and versions are sent there.

- The list is attached to the run as `shipped-dependencies`: `shipped.cdx.json`
  (CycloneDX 1.5) and `findings.json`.
- Findings are kept in one issue labelled `no-auto-processing`, with a comment
  when a finding is new, closed when nothing is left. A maintainer who closes it
  keeps it closed until a finding appears that it does not list.
- A red run means that the check could not be made (the install, the build, OSV
  or a package of the build that is not in the lockfile). The issue then stays
  as it is.
- The job that installs and builds has read access only; the job that writes the
  issue installs nothing and runs only on `main`.

Code copied into `src/ext/` has no version to look up and is not covered.

## Operational Notes

- Pipeline behavior in forks can differ because secrets and permissions differ from the main repository.
- Keep release changes tested in the main repository release workflow before relying on them.
- Keep this document in sync with `pipeline.yml` — including the Mermaid
  diagram — as part of any pipeline change (same convention as
  [BUILD-ENV.md](BUILD-ENV.md)).

## Recovering From A Bad Release

If a bad release slips through:

1. Delete the incorrect GitHub release from the releases page.
2. Revert release content changes in [../CHANGELOG.md](../CHANGELOG.md), [../package.json](../package.json), and [../package-lock.json](../package-lock.json).
3. Merge the corrective PR.
4. Remove the incorrect npm version if needed:

   ```console
   npm unpublish @rockcarver/frodo-lib@<version>
   ```

5. Delete the incorrect Git tag if it blocks a corrected re-release:

   ```console
   git push --delete origin v<version>
   ```

6. Re-run the manual release workflow with the intended release type.

### The package is published but the `Release` job failed

If `npm-release` succeeded and the `Release` job did not (the push of the
release commit was rejected because `main` had moved is the known case), the
version is on npm but has no version commit, tag or GitHub release.

- **Do not dispatch again.** The next version is computed from the latest tag, so
  the run would try to publish the same version, which npm refuses.
- **Re-running the failed jobs does not help** when the push was rejected: the
  `Release` job starts from the commit the run was dispatched from again.

To complete the release by hand:

1. Download the `build` artifact of the run (`gh run download <run id> -n build`)
   and unzip `package.json`, `package-lock.json` and `docs/` from `build.zip`;
   they are what the `Release` job would have committed.
2. Add the `CHANGELOG.md` entry of the version, written from the pull requests
   merged since the previous tag (the pipeline's changelog step needs its model
   key and cannot be re-run), and open a pull request titled `Updated
   changelog, version, and docs for release v<version>` with these files. Merge
   it when its checks pass.
3. Create the annotated tag `v<version>` on the merge commit and push it, then
   create the GitHub release for it (a pre-release for a prerelease) with the
   section of the changelog as its notes and the assets of the other releases:
   `CHANGELOG.md`, `LICENSE` and `Release.txt`, which holds the commit the run
   built.
4. The documentation site is deployed by the `Doc` job of the next release.
