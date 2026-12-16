# Frodo security command group

**Status: confirmed by the maintainer on 2026-12-08. The library part (`frodo.security`: evaluator, catalogue loader, source readers, scan, baselines, mitigation simulation, and the plan of a mitigation on live data, which reads and writes nothing) is implemented in frodo-lib and is experimental. So is the code that applies and reverts one mitigation, the HttpOnly flag of the cookie of an authentication tree, which has no command and whose behaviour on a tenant has not been verified yet (Q12, Q14). Everything about the command line (frodo-cli), MCP, other writes, journeys and catalogue distribution is planned design and is not part of this library. No automatic merging.**

The feature is **experimental**: the finding id algorithm, the evidence fingerprint, the baseline `schema: 1` and the check and layer JSON may still change. The planned command group is `frodo security`; the library namespace is `frodo.security`. Finding ids use the `SEC-` prefix. No tenant writes are part of release 1; the one writer of the library is not used by any command or tool.

Sections that describe planned work say so in their title or their first line. Sections 3 to 7 and 9 describe what frodo-lib does today.

## 1. Scope and delivery

`frodo journey validate` remains unchanged: it checks journey integrity during import/export. The security group answers a different question: the security posture of one or more realms, across configuration artifacts, with persistent findings and baselines.

- **Release 1, read-only:** `scan`, `describe`, `baseline`, and `checks list|describe|validate|status`; 13 settings checks and 9 journey gating checks; customer data layers and policy overrides. The library has all of this except the command group; the read-only MCP tools are planned and not in the library yet.
- **Release 2, guarded writes:** `mitigate` and `revert`, plus their MCP tools behind the existing approval gate. Release 2 waits for sandbox experiments Q12 and Q14. The library already has `apply` and `revert` for one check; no command and no MCP tool calls them.
- **Later:** `checks update`, catalogue download/signing/cache/pin/rollback.
- **Deployments:** Cloud first. ForgeOps and classic run best-effort and always print “not validated on this deployment type.”
- **Catalogue:** bundled in release 1, under frodo-lib, with independent `catalogue-YYYY.MM.DD` tags. After a reviewed PR, any authorized frodo-lib maintainer may cut the catalogue tag. Definitions are data; the commands, evaluator, source adapters, and allow-listed writers are code.

Maintainers approve checks and mitigations by reviewing them into the repository. Guide citations and verified claims are optional provenance, not an approval gate. A cited quote that disappears still fails verification.

## 2. CLI (planned, frodo-cli)

This section is design for frodo-cli and is not part of this library. Conventions follow existing `FrodoCommand` positional arguments, authentication, `--json`, `-d/--dry-run`, `-y/--yes`, id/all options, and local commands. Existing reserved short options are not reused.

```text
frodo security scan      [host] [realm]
frodo security describe  [host] [realm]
frodo security baseline  create|update|diff|accept
frodo security checks    list|describe|validate|status
frodo security mitigate  [host] [realm]   # release 2
frodo security revert    [host] [realm]   # release 2
```

### 2.1 Scan

Options:

- `-b, --baseline <file>`; default `.frodo/security-scan/<alias>.baseline.json`.
- `--fail-on <risk>`, default `high`; only new or reopened findings fail the scan.
- `--risk <risk>` hides lower-risk findings without removing them from counts.
- `--checks <id...>`, `--families <name...>`, `--references`.
- `--policy <file>`, `--catalogue <file...>`, `--strict-catalogue`.
- `--no-custom-layer-warning` silences only the run-level warning for custom layers. The enduring `origin: custom` marks and per-plan warnings cannot be silenced. `.frodo/security-scan/config.json` can instead contain `"customLayerWarnings": false`.

With no explicit realm argument or `FRODO_REALM`, discover and scan every accessible realm, including root; this is a complete environment assessment, not an implicit alpha/root-only scan. An explicitly supplied realm, including `alpha` or `/`, restricts the scan to that one realm. Each realm has its own sources, findings, report, and realm-tagged baseline records. Select applicable checks using `applies.deployments`. JSON emits an array of per-realm reports for a whole-environment scan and one report object for an explicitly narrowed scan. Text names the realm before each report. A realm-listing failure is exit 1; an empty realm list means no realm was scanned, which is incomplete coverage, exit 2. The library reports each realm truthfully and leaves this decision to the command.

Output always reports coverage: checks run and skipped, unreadable sources, definitions not loaded and why, and advisory-only checks. A clean result must never imply security when coverage is incomplete. Text groups findings under each check's human-readable name and prints concise finding lines with stable ids. Impact, severity rationale, evidence, and mitigation details belong only to `frodo security describe -i <finding-id>` and `frodo security checks describe <check-id>`; the text report points new/reopened findings to the realm-qualified `frodo security describe -i <id>` command. `--references` prints optional titled guide links once per check, without repeating them for each affected object. Describe text wraps at the actual terminal width and aligns continuation lines; documentation links remain complete on their own lines.

Exit codes:

- `0`: no new or reopened finding at or above `--fail-on`.
- `1`: such a finding exists; `checks validate` also uses 1 for validation/test failures. Bad arguments, login failure, and failed independent realm operations also use 1, following existing CLI records.
- `2`: a scan ran but its coverage is incomplete because a source was unreadable, or under `--strict-catalogue` a definition was not loaded; also when no realm was scanned at all. Coverage failures take precedence over finding exit 1 for a single scan; a failed independent realm summary remains 1 under the multi-operation record. A source that the deployment does not offer here (see section 3) is not an incomplete scan.

### 2.2 Other read-only commands

`describe -i <id>` prints the finding, evidence, rationale, mitigation plan with resolved `from`/`to`, parameters and bounds, preconditions, blast radius, reversibility, manual console/REST/docs routes, and minimum versions.

`baseline create` records an initial open baseline. Every baseline finding records its realm; comparison, resolution and pruning only affect the scanned realm, never another realm sharing the file. A legacy single-realm baseline uses its environment realm when necessary; an untagged multi-realm/unknown realm record is never pruned by a narrowed scan. `baseline update` refreshes it and `--prune` removes resolved findings. `baseline diff` reports configuration and catalogue changes. `baseline accept -i <id> --reason <text> --owner <who> [--expires <date>]` accepts a finding; `--check <id>` accepts a group. `--owner` is mandatory. The default expiry is **90 days** from acceptance unless an explicit date is supplied.

`checks list` summarizes display name, id, family, risk, applicability, strategy, and minimum version; `--skipped` includes load failures. `checks describe <id>` gives a readable explanation, severity rationale, mitigation, guides, and review provenance; `--json` includes the full definition and tests. `checks validate <file...>` validates customer layers and runs inline tests, including mitigation simulation. `checks status` reports versions, layer hashes, runtime versions, and definitions not loaded. These commands are local and require no tenant. Catalogue update is not in release 1.

### 2.3 Mitigate and revert — release 2 (planned for the command line; the library part exists)

The library does the steps below that touch the tenant, as `frodo.security.mitigate.apply(findings, options)` and `frodo.security.mitigate.revert(options)` (experimental). There is one writer, for the authentication settings of a realm, and one row on the list of writes: the check `authn.tree-cookie-not-httponly`, the path `trees.authenticationTreeCookieHttpOnly`, `false` to `true`. What the library does not have is the command line, the display of steps 3 and 4, `--all`, `--max-risk`, `--param`, and the MCP tools: the two capabilities are listed in the registry as excluded, mutating and critical. The caller passes the findings, one approval for each (the finding id and the `writesDigest` of its plan), the journal read so far, and a hook, `saveJournal(next)`, which the library awaits before a request and after it; without a hook nothing is written, and a hook that fails before a request means no request. What the caller hands over is read once, before the first request, and used as that copy: a finding counts for its `id`, `check`, `realm` and `fingerprint`, an approval for its `findingId` and `writesDigest`, each read as a member that the object has itself and holds as data (a member that only a prototype holds, a member that is not enumerable and a member that is not text are not there, so the finding or the approval is refused and the call fails closed; a getter, a proxy or a list with a hole is refused, and nothing of the caller is called while they are read); the journal, the parameters, the policy, the versions and the layers are copied once, so a getter in them is read once and its value is the one used, and the parameters and the policy must be objects. A `references` or `traffic` precondition cannot be checked by the library and is not covered by the digest, so a mitigation that has one is refused and a person makes the change. Every finding gets a result with a status and a fixed reason, and the first `unexpected` or unreadable read-back stops the run: the findings after it are `skipped`.

`mitigate` takes `-i/--id <id...>` or `-a/--all`; `--all` includes guarded mitigations and confirms each finding individually unless `--yes` is supplied. No bundled check is `automatic` today. It also supports `--max-risk`, bounded `--param <check>.<name>=<value>`, dry-run, baseline, journal, policy, and catalogue options.

Application flow:

1. Freshly read the artifact and refuse if its fingerprint changed.
2. Check preconditions and whether the deployment accepts direct writes: a Cloud tenant whose environment information says `immutable` and `locked` are both exactly `false`. Anything else (another deployment, a missing or non-boolean member, a request that failed) is refused, so the check fails closed, and it is asked again for every call, `revert` included. On immutable upper Cloud environments, recommend development plus promotion.
3. Show resolved changes, blast radius, reversibility, and all warnings; repeat custom-layer warnings.
4. Confirm guarded changes. The confirmation is an approval of one finding bound to the `writesDigest` of its plan (a digest of the raw writes and of the `confirm` messages that were shown); a plan that is made again and differs in either has another digest, and the approval no longer holds.
5. Simulate on a copy and re-run the check. Refuse unless the finding disappears and all assertions pass.
6. Write only changed properties, one finding at a time and one object at a time, and only a write that is on the list of writes the library may make (by bundled check, path and the two values, never by source; a check of a customer layer is never written). The journal receives the entry, `pending`, before the request, and a journal that cannot be saved means no write. The whole object is sent back with exactly the planned property changed; the library sends no `If-Match` yet (whether the platform offers optimistic concurrency for these settings is part of Q14), so a change made by someone else between the read and the write cannot be detected, and a test pins that window.
7. Read back and compare the whole object with what was expected: a difference in any path, the planned one included, is `unexpected`, is reported by path and never by value, and stops the run; the one exception is the top-level `_rev`, which the platform may change when it stores (a `_rev` below the top, in another object, counts). A write that the platform refuses is `failed` and the run goes on, unless the read-back shows something that is not the planned change. Nothing is ever put back automatically. Re-run the check on the read-back, and journal the result. A later scan reports the finding `resolved`; setting the baseline status `mitigated` is a separate step.

Guardrails: never delete an artifact, write a credential, or touch a secret. Writers are allow-listed per bundled check, path and value, not per source, and have fake-tenant tests. Mitigation refuses a read-only scan credential.

`revert -i <id...>` or `--run <journal-run>` writes `from` back only while the current property still equals `to`; otherwise it refuses and shows the difference. Only reversible mitigations can be reverted: an entry that was reverted already, that is still `pending` (what it did is not known), that `failed`, or that was not read back as expected is not reverted. A revert is made only for the inverse of a row of the list of writes (the entry's check is on the list and belongs to the library, and each of its changes has the path and both values of a row), because the journal is data that the caller hands back and what an entry says is not enough to write it back. A property of another path that changed since the write is kept and is not an error. In the library, `revert` takes the journal, the run or the finding ids, and a realm (optional, the default realm of the deployment when it is left out, as for a scan and a plan: an entry of another realm than the one of the call is refused, since the realm of an entry is the one thing that nothing can check, so it never chooses where to write); it asks the environment again, reads the object again, and takes the writer from the check that the loaded catalogue has for the entry, never from what the entry says of its subject.

## 3. Findings and JSON

```text
Finding {
  id, check, subject {type,id}, risk, confidence?, title,
  name?, explanation?, riskRationale?, documentation[],
  evidence, fingerprint, guide[], applies[], origin, mitigation
}
```

- Id: `SEC-<family>-<8 uppercase hex>` from SHA-256 of check id, realm, subject type, and subject id joined with NUL. Extend on collision.
- Families: JRN, ATH, SES, OA2, PWD, SCR, ESV, IDM, LOG, ENV, ADM. Customer families begin with X. Loaded checks and findings carry `familyLabel`, pairing a human-readable family name with the code, for example `Authentication (ATH)` and `Custom (XAT)`.
- Fingerprint: first 12 hex of SHA-256 over evidence JSON, in which every list of plain values is sorted first, so that a tenant that lists the same values in another order keeps the fingerprint. Changed evidence reopens an acknowledgement. The formats are unreleased: a baseline written by an earlier prerelease reopens such records once, and one `accept` rewrites it.
- Risk: `critical high medium low review info`; `review` requires human review and does not fail CI by default.
- Origin: `frodo` for bundled definitions, `custom` for every customer layer. This classifies the definition, never the cause of a finding. Human-readable descriptions use `Definition: Bundled with Frodo` or `Definition: Custom (customer-provided)`, while JSON retains the stable `origin` code.
- Evidence never contains secret values. Planned for a later release: script secrets are represented only by location and hash, with output/baseline/journal leak tests. Evidence is limited to an allow-list of paths per source; text is cut at about 4096 characters (masking can add a few characters per address), lists at 1000 items and nesting at 8 levels, objects are omitted, and the user info of every URL in a text (`scheme://user:secret@host`, in any scheme and case, also `//user:secret@host`, wherever it stands in the text and also when the password holds `@` or `:`) is masked. The same pass masks a bearer credential: the word after `Bearer` or `Basic` (any case) when it is shaped like a token, which is at least eight characters of letters, digits and `._~+/=-` and holds a digit or one of `=`, `.`, `+` and `/`, and any text that starts like a JSON web token (`eyJ` and at least eight more letters, digits, dots, underscores or hyphens), because a name or an id that a person typed can hold a pasted credential. A name that starts with one of those words (`Basic Login`, `Basic Web App`, `The basic journey`) is a word, not a token, and stays as it is, so that two journeys keep two subject ids; the price is that a credential that holds only letters and hyphens (`Bearer plain-words-only`) is not masked. Two forms of user info are not masked: user info that itself holds a blank (`http://u:pa ss@host`), because whitespace ends an address on purpose (a sentence with a bare `//` and a mail address after it stays as it is), and the backslash form (`http:\\u:secret@host`); AM validates a redirect URI as a URI, which refuses both, and masking them is a follow-up. The same limits apply to the subject id and the title of a finding (a client with a huge `_id` does not make a huge report), while the id of the finding is derived from the whole subject id and so does not change for an id that is cut. The values that a mitigation plan would write (`to` of a step, a value it adds, the key of an object) get the same limits, except that a plain object is kept because a plan may add a whole element. A `${...}` template copies one text, number or boolean from the data (a `foreach` item, the policy or a parameter) and masks it like evidence; an object or a list under the field is not copied (`[object omitted]`). Those limits apply to the values inside a step. The number of steps is not limited: a plan is as long as the list it comes from (one step per item of a `foreach`), while an evidence list stops at 1000 items; a plan is never cut, because a cut plan would describe a change that is not the one to make.
- A source that a Cloud deployment does not offer in the root realm is **not applicable**. The root realm of a Cloud deployment is restricted: when it refuses a read of any of the six sources (HTTP 403 or `OPERATION_NOT_AVAILABLE`), that source is not applicable there. The source is listed in `coverage.sourcesNotApplicable` with its reason and checks, those checks are listed in `notApplicable` and counted in `coverage.checksNotApplicable`, and the scan is not incomplete. The same answer in any other realm or on another deployment type is an unreadable source, and so is every other failure in the root realm: a server error, a network failure, and a 404 of the authentication settings, the OAuth2 clients or the journeys. Three sources do not take a 404 for a failure. The password policy: the root realm of a Cloud deployment has no password policy (the library says so for the config entity `fieldPolicy/user`), so a read of it that answers 404 and nothing else makes the source not applicable there, with the reason `Not offered in the root realm of a Cloud deployment: the root realm has no password policy`; a 404 of any other realm or deployment, and a failure that wraps a 404 and another failure, stay unreadable. The session service: a realm that answers 404 has not added the session service and inherits the global one, which the source then reads (below); a failure that wraps a 404 and another failure does not. The OAuth2 provider: its read answers a realm that has no provider with no value, and the checks of the provider then run on an empty configuration.
- The error of an unreadable source names what could not be read and ends with the answer that the failure carries, when it carries one, as a short fixed text: `Error reading security session service (HTTP 500)`. It holds an HTTP status number and a code of the library or one of a short list of well-known network and certificate codes of the transport (for example `OPERATION_NOT_AVAILABLE` or `ECONNREFUSED`; any other code is left out), never a body, an address, a host name or a credential.
- A check that cannot be evaluated against its source data (for example a validator list that is not a list) never throws: its findings are dropped, it is listed in `coverage.sourcesUnreadable` with the check id, and the other checks of the scan still run.

JSON has `schema: 1` and contains tool versions; environment and deployment; catalogue version, layers, hashes, not-loaded reasons and the checks that customer layers disabled or whose risk they overrode; coverage; risk/status summary; findings; `failOn`; and `exitCode`.

Potentially unbounded client collections use cursor paging and asynchronous iteration; evaluation proceeds per page instead of materializing the complete collection. A failed continuation preserves `lastGoodCookie` for resuming and leaves every check on that source unevaluated, so partial data cannot resolve or prune baseline entries as though coverage were complete. `frodo.security.scan()` evaluates one realm as a library operation; the CLI composes these scans across all discovered realms for the whole-environment default. The original non-paged OAuth2-client API behavior remains unchanged when paging is not requested.

## 4. Mitigation definitions

Strengths are `automatic`, `guarded`, and `manual`. No bundled check is automatic today. A custom layer may declare automatic mitigations only when it sets `allowAutomatic: true`; runtime use additionally requires the operator’s `--allow-custom-automatic` option or `"allowCustomAutomatic": true` in `.frodo/security-scan/config.json`. Without runtime enablement, the finding remains visible, its mitigation degrades to a manual plan, and a warning explains why. All reports retain `origin: custom`, including when custom automatic mitigation is enabled.

A mitigation has a summary, optional minimum versions, typed bounded parameters, data-only script steps, preconditions, reversibility, and a manual route. Interpretation resolves `${policy.x}`, `${param.x}`, and `${<foreach-name>.field}` into a flat list of writes (as long as the list a `foreach` runs over; see the limits of evidence above). That list drives plans, dry-runs, journals, and writers. It is a report: its values are cut, masked, and an object that a template would copy is replaced, so a writer of a later release must resolve every value from the live data again and must not read the printed `to`.

That resolution is `frodo.security.mitigate.plan(findings, options)`. For each finding it reads the sources of the finding's check once, finds the finding again by the digest behind its id, among the findings of the same check (a vanished or changed finding is reported as `gone` or `changed`; an id that two live findings of the check match, or that belongs to another check, is `refused`), resolves the script raw (whole values, unmasked, copied, from the one element or answer that the finding came from), applies the writes to a copy of that data and runs the check again on the copy. The result, a `SecurityWritePlan`, holds the raw `writes`, the printable `report` (the cut and masked plan of the fresh finding) and the answer of the simulation; its status is `ready` only when the finding is gone from the copy and every assertion holds, and a finding that no script can mitigate is `manual`. Whatever goes wrong on the copy (data that the writes do not fit, a re-run that cannot be evaluated, an assertion that fails) is the answer for that finding, with its own reason, and never an error of the call. A finding that is passed in counts for its id, check, realm and fingerprint only. The plan is made under the policy, layers and parameters that it is given, so a caller passes those of the scan: the fingerprint covers what a finding shows and not the policy, so a scan made under another policy can show a different plan from the one that comes back. `writes` holds raw configuration values: it is never printed, logged, stored or sent, and applying a mitigation (`apply`) does not print, log or send it either: its results and its read-back name paths and never values. The one place that stores raw values is the journal, and only the `from` and `to` of the property that was changed, which a revert needs; the journal refuses a value that the limits of a report would change (a URL with user info, a bearer credential, text or a list over the limits). It does not recognise another secret in plain text; what keeps one out is that an entry is made only from a write of the list (the builder of an entry refuses any other), whose properties are on the safe list of paths. A plan that is `ready` carries `writesDigest`, a SHA-256 digest of the raw writes and of the `confirm` messages of its report; the digest holds none of the values and is what an approval is bound to. `plan` writes nothing to a tenant.

Operations: `set`, `remove-values`, `add-element`, `set-in-element`, one-level `foreach`, and `assert`; steps may have `when`, and `foreach` may have `where`. `path: "."` addresses the current item. Parameters support number/string/boolean, defaults, min/max, enum, and explicit overrides.

Every path a script reads or writes, and every `${item.field}` template, must be on the allow-list of the check's source (the same list that limits evidence), relative to the list it addresses; `__proto__`, `prototype` and `constructor` are never accepted as a segment. A definition that breaks this is not loaded. A regular expression in a definition (`anyMatches`, evidence `matching`, `remove-values.matching`) must stay inside a conservative subset that bounds the work of the engine: at most 200 characters, no backreference or lookaround, no quantifier or alternation inside a quantified group, at most one unbounded quantifier, and one budget for everything else that opens several paths: a bounded quantifier multiplies it by its upper limit plus one, and an alternation whose branches could match the same text multiplies it by its number of branches (an alternation whose branches start with different plain characters, such as `(/|$)`, costs nothing). The budget is at most 256, or 2 when an unbounded quantifier is present, and the alternations alone are at most 8, so `(a|a)(a|a)(a|a)(a|a)b` is refused. Lookaround and modifier groups are refused; `(?:...)` and `(?<name>...)` are plain groups. The subset limits the number of paths; one unbounded quantifier followed by a long continuation is still quadratic in the length of the text, so the text is limited too: **a pattern is run on the first 256 characters of a value, and what follows is not looked at** (one place, `securityRegexTest`, runs every pattern). At 256 characters the slowest accepted pattern measured takes about 20 ms; at 4096 characters such patterns took 400 to 900 ms, and at 999 characters 550 ms on the first run, because V8 interprets a regular expression the first time it runs on a text shorter than 1000 characters. A pattern that looks at the start of a value sees all it needs as long as what it looks at stands inside that window (`^openid` does; `^\s*http://` needs the `http://` inside it, so 250 or more leading blanks hide it and 249 do not); a pattern that looks for a character anywhere in a value (the `*` of the bundled redirect check) does not see one after the 256th character; an end anchor (`$`) matches at the end of the cut text, so a pattern that ends with `$` can match a longer value that begins the way the pattern says (no bundled pattern does). A pattern that comes from the policy is checked when the check runs. A text of a script, a predicate value or a parameter default may have at most 1000 characters.

Precondition kinds: `confirm`, `references`, and `traffic`. Every mitigation states its consequence. Scripts cannot execute code, call URLs, read files, escape the source artifact, delete artifacts, or write secrets. Simulation must clear the finding and satisfy every assertion both in catalogue validation and before any live write.

Persistent account lockout is the safety example: AM duration 0 means persistent lockout, so changing 0 to 15 would weaken the control. The shipped mitigation only enables lockout and confirms helpdesk unlock handling and denial-of-service consequences.

## 5. Baseline and journal

The baseline is a sorted, reviewable configuration file with schema/tool/environment/catalogue/policy hashes and one record per finding:

```json
{
  "fingerprint": "7e901ea4daaa",
  "status": "acknowledged",
  "firstSeen": "2026-12-08",
  "lastSeen": "2026-12-08",
  "acknowledgement": {
    "reason": "called by an app",
    "owner": "owner",
    "created": "2026-12-08",
    "expires": "2027-06-08",
    "fingerprint": "7e901ea4daaa"
  }
}
```

Statuses: `open`, `acknowledged`, `accepted-risk`, `mitigated`, `false-positive`. A baseline is checked when it is read: a record whose status is none of these, or one that is `acknowledged`, `accepted-risk` or `false-positive` without the whole acknowledgement above (a reason, an owner, a created and an expires day, and the fingerprint), is refused with an error (the command exits 2), because a damaged or hand-edited record must not hide a finding. `accept` writes the whole acknowledgement, so every baseline it wrote stays readable.

| Scan state | Baseline state | Comparison | CI |
| --- | --- | --- | --- |
| present | absent | new | fails at/above threshold |
| present | open, same fingerprint | known | no |
| present | acknowledged, same fingerprint, unexpired | acknowledged | no |
| present | changed fingerprint or expired acknowledgement | reopened | fails at/above threshold |
| absent | any | resolved | no |

This is a ratchet: an existing estate can accept its current baseline and fail only on new/reopened findings. Catalogue additions, retirements, and risk changes are distinguished from tenant changes in diffs.

Repository files: `.frodo/security-scan/<alias>.baseline.json`, `<alias>.journal.json`, `policy.json`, `layers/*.json`, and `config.json`. Per-user downloaded catalogues, when later supported, live at `~/.frodo/security/catalogue/<version>/` with an atomic `current` switch.

The journal is `{ "schema": 1, "entries": [...] }`, flat and append-only: one entry for each write of one finding. An entry has `id`, `run` (a text id that the entries of one call share, which `--run` selects), `findingId`, `realm`, `check`, `subject`, `status`, `timestamp`, `credential` (the identity of the credential that wrote: a service account id, or a user name; taken from the state with no request), `versions` (`lib`, `catalogue`), `changes` (`path`, `from`, `to`, raw, for the properties that changed), `reversible`, and, once reverted, `revertedTimestamp` and `revertedCredential`. The statuses are `pending` (written to the journal before the request, so that an entry that is still `pending` on a later read says that what the write did is not known), `applied`, `failed`, `unexpected` and `reverted`. An entry never contains a whole artifact: it holds no member beyond these, and a value that the limits of a report would change (a URL with user info, a bearer credential, text or a list over the limits) is refused, when an entry is made and when a journal is read; what keeps any other secret out is that an entry is made only from a write of the list of writes (the builder of an entry refuses any other write, and a check of a customer layer). A journal is checked when it is read, with its members read as the object's own and with a fixed message for the schema, which is never echoed, like a baseline: a schema other than 1, an unknown status, a missing member, an unknown member, a duplicate id, a timestamp that is not the form the library writes, a realm that is not a realm name (letters, digits, `_`, `.` and `-` in each element, no element of only dots and none named `realms`, so that it cannot change a request path), a path that is not usable, a value that may not be journaled, or a size over the limits (10000 entries, 100 changes, 8192 characters of text) is refused with an error that names the entry by position and never a value. Baselines and journals are pure library data; the CLI owns file I/O and the file `.frodo/security-scan/<alias>.journal.json`, and the library hands the whole next journal to a hook of the caller before each write and after it.

## 6. Catalogue, layers, and policy

A layer is JSON `{schema, catalogue, namespace?, checks[], disable[]?, override?}`. Built-ins live as one JSON file per check under `catalogue/checks/<source>/`. `catalogue/checks/index.ts` explicitly imports every file and assembles the catalogue in memory; the packaged library still ships one bundled module and performs no runtime built-in file discovery. Structure tests require every file to be indexed and hashed in the manifest. `catalogue/guides.json` maps stable `guide` and mitigation `docs` keys to reviewed titles and full HTTPS URLs. Loading adds `documentation: [{reference, title?, url?}]` to checks and findings without changing ids or fingerprints. Resolution is entirely offline: Frodo neither fetches a guide nor opens a browser automatically. Unknown/custom keys stay visible as unresolved references and are never converted into guessed links; structure tests require a mapping for every bundled reference.

Customers may supply either a standalone check JSON object or a complete layer document wherever `layers` are accepted. A standalone check forms one custom layer named `custom:<check-id>` and infers its namespace from the first id component. Standalone automatic mitigations still require the `allowAutomatic` declaration of a full layer. The CLI reads sorted `*.json` files from `<working-directory>/.frodo/security-scan/layers/`, followed by every explicit `--catalogue` file. The working directory comes from invocation or `-D`; layers are project-local, not installed with frodo or implicitly read from the user's home directory. The CLI owns filesystem I/O; the library normalizes either input form in memory.

Each check has `id`, three-character `family`, title, risk, mandatory `requires.lib`, optional `requires.cli`, deployments, optional guides/claims/basis, one `read` source, evaluator, subject templates, evidence paths, mitigation, and inline tests. Every bundled check also has a human-readable `name`, an `explanation` describing what the configuration means and its possible impact, and a `riskRationale` explaining its default severity; structure tests require all three. Custom checks should supply those same fields. Describe commands identify missing custom explanations instead of inventing security reasoning, and formatting never changes ids or evidence fingerprints.

Release 1 sources: `authn-settings`, `session-service`, `oauth2-provider`, `oauth2-clients`, `password-policy` and `journeys`. The `journeys` source reads every journey of the realm and the nodes that decide what its edges mean (the bulk node read is incomplete, so the nodes it lacks are read one by one, at most 2000 of them), runs the pure analysis `analyzeSessionGates` and returns one derived record per journey (verdict, flags, counts, a bounded path), never the configuration of a node. Planned: scripts, CORS, ESV, `service-accounts`, IDM config, and AM global settings. The session service checks read the session service of the realm itself; a value that a user, a node or a tree overrides at a lower level is not read. A realm that has not added the session service answers 404 and inherits the global one: the source then reads the global session service and the checks evaluate its values for that realm, and a realm with its own service never reads the global one. If the global service cannot be read, the source is unreadable, and its text names the global service (`Error reading security global session service (HTTP 500)`), which differs from the text of a failed read of the realm. The finding of an inherited value does not say that it is inherited (the explanation of the check does).

Evaluators: `property`, `each`, `lacks`, `select`, and named built-ins for real graph analysis. Predicates: `eq ne gt lt in absent present containsAny anyMatches`, combined with `all`, `any`, and `not`.

Layer order is bundled, pulled (later), then customer. Customers may add namespaced checks, disable checks, and override risk only. They cannot redefine built-ins, use a namespace of the bundled catalogue, change bundled mitigations, or bring code. Nothing is weakened silently: every disabled check and every risk override is listed in the result (`catalogue.disabled`, `catalogue.overridden`, `coverage.checksDisabled`, `coverage.checksOverridden`), and a finding whose risk a layer changed carries `riskOverriddenBy`. An id that any layer defined, or that a layer disabled, cannot be defined again. Automatic custom mitigations require both the layer declaration and explicit operator enablement described above. Invalid/too-new runtime entries are skipped with warnings; author validation reports every problem. Every run warns once per custom layer unless explicitly silenced as described above. Every custom finding stays marked `origin: custom`; every custom mitigation plan has an unsilenceable warning.

`catalogue/policy.defaults.json` supplies thresholds, initially session idle 15 minutes, maximum session 120 minutes, and minimum password length 12. Repository or explicit policy files deep-merge overrides; the effective policy hash enters the baseline.

Planned (not in the library) low-risk check `serviceaccount.broad-scopes` warns when the scan credential substantially exceeds the required read-only scopes. It requires the future `service-accounts` source and Q13 verification. Documentation must recommend a separate read-only service account for scans.

## 7. Version and capability gates

| Gate | Too old or unsupported |
| --- | --- |
| check `requires.lib` / optional `requires.cli` | do not load; warn with required version |
| mitigation `requires` | report finding but degrade mitigation to its manual plan and warn |
| unknown source/evaluator/predicate/script op | do not load regardless of declared version |
| malformed definition | skip with warning at runtime; report every problem in author mode |

`capabilities.json` records the first lib version supporting every capability. Validation derives minimum versions and rejects a lower declaration. Semver comparison includes numeric prerelease ordering. Warnings appear on each affected run, in JSON `catalogue.notLoaded`, and in coverage; strict mode turns them into exit 2.

Each capability states the library version that first ships it, and a bundled check requires the highest version of the capabilities it uses (a test requires both). Every capability but one first shipped with the catalogue, `SECURITY_CAPABILITIES.baseline` in `capabilities.json` (`5.0.0-71`); the `journeys` source and the nine checks that read it need `5.0.0-72`, a placeholder until the release that carries them is cut. A library older than a check loads the checks it is new enough for and says so for each other one in `catalogue.notLoaded`; a library older than the baseline loads none. Versions without `lib` and a library version that is not a semantic version are refused with one error; build metadata (`5.0.0+build`) is accepted. A check that requires `frodo-cli` is not loaded when the caller supplies no cli version.

## 8. Distribution — later (planned)

Release 1 is bundled and offline; scans never pull definitions. Later `checks update` will fetch a manifest from a pinned configurable HTTPS URL, reject older or hash-mismatched content, validate with the same loader, atomically switch the per-user version cache, and retain rollback/pinning. Signing is required before pulling/autoupdate. Update requests carry no tenant data. MCP never updates the catalogue or accepts caller-supplied layer paths. Pulled definitions cannot exceed `guarded` strength. Locally configured customer automatic mitigations use the separate explicit layer and operator options described above.

## 9. Library and implementation layout

```ts
frodo.security.scan(options)
frodo.security.describe(finding)
frodo.security.checks.{load,validate,status}       // update later
frodo.security.baseline.{compare,accept}
frodo.security.mitigate.plan(findings, options)          // reads only; experimental
frodo.security.mitigate.apply(findings, options)          // writes one tenant object per finding; experimental
frodo.security.mitigate.revert(options)                   // writes back what a journal entry changed; experimental
```

Pure functions receive caller-supplied I/O. A scan reads each source once. Unreadable sources are returned explicitly, never silently skipped.

frodo-lib: `src/ops/security/` with `SecurityOps.ts` (the facade), `SecurityTypes.ts`, `Evaluate.ts` (evaluator, mitigation interpreter and simulation), `Mitigate.ts` (the plan of a mitigation on live data), `Safety.ts` (regular expression subset, path allow-list, evidence limits), `Catalogue.ts` (loader and validation), `Documentation.ts`, `Family.ts`, `Version.ts`, `Baseline.ts`, `Journal.ts` (the journal as pure data), `Environment.ts` (whether the environment takes a direct change), `ReadBack.ts` (the comparison of an object that was read back with the one that was expected), `WriteApproval.ts` (the digest of a plan and the check of an approval), `Writers/index.ts` (the list of writes the library may make, and the type of a writer), `Writers/AuthenticationSettings.ts` (the writer of the authentication settings of a realm), `Apply.ts` (the order of one write: the environment, the plan made again, the approval, the journal, the request, the read-back), `Revert.ts` (the same order for the entries of a journal), `Sources/*.ts` and the bundled `catalogue/`. Planned and not present: `Update.ts`. There is no separate `simulate`: a plan already carries the simulation of its writes. `security` is registered in `src/lib/FrodoLib.ts` with capability metadata and policy tests, help, and docs.

frodo-cli (planned, not part of this library): new `src/cli/security/` commands, group registration in `src/app.ts`, and sample help data. `checks` commands are local. MCP exposes all read-only operations first; mutations wait for release 2 and use the existing approval gate.

## 10. Initial checks and the journey family

The 13 built-in checks are:

| Id | Risk | Strategy |
| --- | --- | --- |
| authn.lockout-disabled | high | guarded |
| authn.tree-cookie-not-httponly | medium | guarded |
| authn.demo-key-alias | info | manual |
| session.idle-timeout-long | medium | guarded |
| session.max-time-long | low | guarded |
| oauth2.pkce-not-enforced | medium | guarded |
| oauth2.client.idtoken-not-encrypted | low | manual |
| oauth2.client.insecure-redirect | medium | manual |
| oauth2.client.implicit-grant | medium | guarded |
| oauth2.client.password-grant | medium | guarded |
| password.min-length | medium | guarded |
| password.no-repeated-characters | low | guarded |
| password.no-dictionary | low | guarded |

The 9 journey checks (family `JRN`, source `journeys`, all manual) report a journey at most once, because their conditions exclude each other (the more specific finding wins); the journey must be enabled and callable directly (not inner tree only, not transactional only, and it issues a session):

| Id | Risk | Reports a journey that |
| --- | --- | --- |
| journey.gate-outcome-reaches-success | critical | has a path to Success past a gate whose deny outcome (False, Locked) leads to Success |
| journey.session-not-gated | critical | has a path to Success with no gate, on which the requester names an identity |
| journey.session-not-gated-no-subject | high | has such a path with no identity and no journey that evaluates it |
| journey.open-registration-session | medium | has such a path that creates an account |
| journey.gate-condition-reaches-success | medium | lets the expired or cancelled outcome of a gate reach Success |
| journey.inner-journey-directly-callable | low | has such a path with no identity and is evaluated by other journeys |
| journey.session-bound-ungated | review | has such a path that starts from Get Session Data |
| journey.session-gate-unverifiable | review | reaches Success only past nodes whose effect is not known |
| journey.custom-gate-undeclared | info | reaches Success only past a node that the table lists as opaque on purpose (a script, a remote call) and whose outcomes look like a decision |

The PKCE mitigation currently uses the exported string value `"true"`; the sandbox experiment on update semantics must verify the provider’s accepted live payload type and update semantics before release 2. Cookie and PKCE checks rest on maintainer judgement where guides are silent; that judgement is retained in `basis`.

Journey gating is derived data, not a built-in evaluator: the `journeys` source reads one realm-wide snapshot, the pure function `analyzeSessionGates` (`src/ops/security/Journeys/Analysis.ts`, with the node classification in `NodeClassification.ts`) turns it into one record per journey, and the nine checks are ordinary `each` checks over those records. It classifies direct/inner/transactional/disabled surfaces, session creation, credential/possession/inherence/federation gates, identity sources, callers, opaque nodes, and conditional outcomes. Unknown nodes are opaque and never implicitly gates. The rule of the analysis is: never fewer findings. The risk of a finding that depends on an opaque or unreadable node is review or info, not critical: that is the price of not knowing. Every opaque node has a reason, spelled out in the code (`OpaqueReason`, internal): `custom` (the table lists the node as opaque on purpose: a script, a remote call, a flow, customer logic that may well be the gate), `unreadable` (the node, or a node inside a page, could not be read, a read beyond the limit of 2,000 one by one reads, or a page of more than 500 nodes whose configuration is not followed), `unknown` (the node type has no row in the table, a node that imitates another one, a page of more than 2,000 outcomes, or a row that says the outcomes are not confirmed) and `unmatched` (a gate of the table whose stored outcomes match none of its pass outcomes). Only `custom` can make a path probably gated: when the outcomes of such a node look like a decision (some lead to Success, some do not), the journey is reported as `journey.custom-gate-undeclared` (info). The other three reasons are doubts: the analysis cannot tell what the node does, so it does not claim a custom gate that may not be there, and a journey that rests on one is `journey.session-gate-unverifiable` (review). A doubt anywhere on a path wins over a custom node on the same path: on the same node (a page that holds both), on another node of the path (before or after the custom node, with other nodes between) or inside an inner journey that the path evaluates (an inner journey that rests on a doubt, that is not there, that is too deep to follow or that was not analysed; a journey that evaluates itself is not a doubt). A doubt on another branch of the journey is a path of its own, and the verdict of the journey is possible then, too. The doubt is a flag that the search carries along the path, next to the flag for a custom node that decides, so that two custom nodes in series stay info and a custom node with a doubt is review. A row of the table that is opaque without a reason is read as `unknown`, so that a missing reason can only add findings. A journey with several paths to Success is described by its worst path, rated as the checks rate it (an identity that is named and not proved, then a path with no subject, then an account that is created, then a path that starts from a session, and for a journey that others evaluate the path with no subject below the account), so the finding never depends on the order in which the platform lists the outcomes of a node. The worst path is chosen across the verdicts as well: a path that reaches Success through the condition outcome of a gate (`journey.gate-condition-reaches-success`, medium, a fact) wins over a path that is only a doubt (review), a custom gate (info), a path that starts from a session (review) or a path with no subject in a journey that others evaluate (low), and loses to a path that the checks rate medium or higher (an identity that is named, a path with no subject, an account that is created); a journey that evaluates this one still reads its gating, so an ungated inner journey is never taken for a gated or less open one. When the search was cut short, or when a wrong wire reaches Success (a critical finding of its own), the rule is not applied. Of two paths of the same rating the record shows the one through the outcome that comes first by name, because the search follows the outcomes of a node in the order of their names: the evidence path and the fingerprint of a finding do not change when the platform lists the outcomes in another order. Declared custom gates remain visible and can be distrusted.

Of the 236 node types, 36 are gates, one (`EmailSuspendNode`) is a gate only when its configuration looks the subject up, and 25 are opaque: 6 with the reason `custom` (`ScriptedDecisionNode`, `RESTNode`, `DaVinciNode`, `IGCommunication`, two Node Designer nodes of the recorded tenant) and 19 with the reason `unknown`. The 19 are nodes that Ping or OneSpan ships and whose outcomes are not confirmed on a tenant (experiment E-J1): `AmsterJwtDecisionNode` and `TypingDNADecisionNode` (a reviewer's judgement made them gates), `KbaVerifyNode`, `BackChannelStatusNode` and the 15 `OS_Auth_*` nodes (several of them are enrolment steps, not decisions). They are classified `unknown` until the outcomes are confirmed, so a journey that rests on one is review, not info. Any other Node Designer node falls to the row of a type that the table does not know, which is `unknown` as well.

A journey whose `noSession` flag is true reports none of the nine checks, because the checks ask about a journey that issues a session. Whether such a journey can still return an authenticated result to the caller without a session (for example the end of an OAuth 2.0 authorization) is not settled; it is an open question for the first check on a tenant (E-J1). If it can, a tenth check of risk low would report these journeys, and the nine would stay as they are. `journey.custom-gate-undeclared` reports direct journeys only; the rows for a journey that others evaluate or that runs only inside a transaction come with the indirect-surface work.

Critical findings combine direct session creation, an ungated path, and an attacker-influenced identity source. Inner/outer reuse is not itself a finding: a fully gated outer journey reused as inner is accepted; an ungated inner-used journey directly callable by name is the offender. Its default risk is **low** when no identity source is on the path. Entry-point references decide whether to gate or mark inner-only.

Scripted Decision nodes are opaque by default. Release 1 supports explicit declarations and opt-in static negative proof, but never infers that a script is a gate or sends every script-containing journey for review when an independent gate protects it. All three declaration mechanisms are supported: Node Designer tags, script annotations, and a registry file, with deterministic precedence and visible provenance. The primary Node Designer syntax is `session-gate` plus `session-gate-pass:<Outcome>`; description text `[frodo-session-gate pass=Authorized]` is the fallback until the sandbox experiments verify tag syntax, length, and promotion behavior. Declarations of custom gates (all three mechanisms) are not part of the first slice: until they are, a custom node that probably decides is reported as `journey.custom-gate-undeclared` (info) and never counts as a gate. A journey that evaluates another journey is reported by its own path; a child's `noSession` or `innerTreeOnly` never protects the parent.

## 11. Work breakdown (planned work)

The first four rows, the first slice of W5 and the first slices of W8 are what the library implements today; the other rows are planned.

| Piece | Acceptance | Release |
| --- | --- | --- |
| W1 evaluator/interpreter/version/loader | catalogue validation in lib CI; prototype parity | 1 |
| W2 five readers | fake tenant per reader; explicit unreadable results | 1 |
| W3 scan/ids/fingerprints/coverage/baseline | stable ids; baseline-state tests | 1 |
| W4 CLI walking skeleton and all read-only commands | scan on corpus prints findings and coverage | 1 |
| W5 journeys source and gating | analyzer parity on corpus and synthetic controls | 1 (first slice in the library: source, analysis and nine checks; parity on a real tenant and declarations still open) |
| W6 layers/policy/origin/warnings/service-account check | examples reproduced; Q13 scoped | 1 |
| W7 read-only MCP | policy tests; no caller layer paths or updates | 1 |
| W8 writers/apply/revert/journal | exact-change fake tests, simulation/read-back, credential/fingerprint refusal | 2 after Q12/Q14 (in the library: `mitigate.plan`, which reads and writes nothing; the pure core of writes (the journal, the check of the environment, the read-back comparison, the digest and the check of an approval, and the list of writes); and `mitigate.apply` and `.revert` with the one writer, for one check, tested against a loopback tenant and never against a real one, so that Q12 (does a tenant accept direct writes) and Q14 (what a whole-object write needs, `_rev` and `If-Match`) are still open; no command and no MCP tool) |
| W9 CLI and MCP mutations | per-finding `--all` confirmation; bounded params; approval gate | 2 |
| W10 update/signing/cache | hash refusal and offline scans | later |
| W11 repo update skill, maintainer-rotated monthly plus on-demand reviews | first reviewed catalogue release; any authorized lib maintainer may tag it | with 1 |

Order: W1 → W2 → W3 → W4 first; W5, W6 and W7 can follow in parallel. Every phase requires green CI in both repositories and no change to `journey validate`. No mitigation ships without its writer and exact-property-change test.

## 12. Risks and open verification

Risks: false confidence from incomplete coverage; breaking callers during mitigation; noise; guide drift; sensitive configuration in reviewable files. Coverage reporting, preconditions, baselines, catalogue hashes, and secret-leak tests are mandatory controls.

Open sandbox questions: Q12 immutable upper environments; Q13 minimal read scopes; Q14 update semantics, `_rev`, and the PKCE value type (the library ignores a top-level `_rev` in the read-back and sends no `If-Match`; the live row says whether the platform returns one for the authentication settings and honours it); Q15 id stability across promotion; Q16 customer policy ownership; Q17 version-specific AM/IDM recommendations. The journey questions are tracked with the journey work. The mitigation of `password.min-length` adds a length validator when no enabled one exists; that this raises the effective minimum (IDM enforces every enabled validator) is not verified on a tenant. No tenant write, active login probe, import, or deletion is authorized by this specification.

Final whole-spec approval is required before calling the design settled. Pushing, opening a PR, tagging, or deleting anything requires explicit approval.
