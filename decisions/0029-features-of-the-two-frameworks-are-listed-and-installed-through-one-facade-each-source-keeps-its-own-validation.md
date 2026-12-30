---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/cloud/FeatureOps.ts
  - src/ops/cloud/EnvFeatureOps.ts
  - src/api/cloud/EnvFeatureApi.ts
  - src/utils/FeatureIdUtils.ts
seal: sha256-g1:1a6f879fe97ec4253a50e525ab97904aeb8597f67e7cce2f09baeee9c10a1f90
---

# Features of the two frameworks are listed and installed through one facade; each source keeps its own validation

## Context and problem statement

An Advanced Identity Cloud tenant has features in two places that share no id: the tenant-configuration features of IDM (`/openidm/feature`, ids with several names such as `am/2fa/profiles`, no status, an install that cannot be undone) and the features of the environment (`/environment/feature`, one name per id, a status, an install that can be undone). The facade listed only the second and a caller who wants "the features of the tenant" had to know both routes, both shapes and which one an id belongs to. The two sources differ in what is safe: a wrong id sent to the IDM route installs configuration for good, and an id that holds a slash or a query would leave the route of the environment.

## Decision

- **One facade lists and installs both.** `frodo.cloud.feature` reads both lists into rows (`id`, `source` `idm` or `cloud`, `status`, `installedVersion`, `availableVersions`) and routes an install by the id; an id that both sources list needs the `source`. The environment functions stay in `frodo.cloud.env` as the layer under it.
- **A row only says what its source said.** An IDM row has no `status`; the library never writes `installed` for it. A status of the environment is passed on in the platform's words, and a version or a status that is not text is left out. Every field is read from the entry's own data properties, never from a getter or a prototype.
- **A source that is not read is an outcome, never an empty list.** The list carries one outcome per source: `ok`, `not-applicable` (the credential lacks the scope; decided by the scope check before the request, as in https://github.com/rockcarver/frodo-lib/blob/main/decisions/0018-the-access-profile-and-the-preflight-check-share-one-set-of-rules.md, and never by trying and swallowing) or `failed` with the error. Only when no source could be read does the call throw (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0024-a-read-does-not-hide-a-refusal-and-the-export-skips-it.md, a read does not hide a refusal).
- **Each source keeps its own validation.** The id of an environment feature is one name; the id of an IDM feature may hold slashes. Both refuse, in one function (`featureIdProblem`), what no id may hold: a blank or control character, a dot segment, an empty name, and the characters `? # ; % \`, which the request path guard does not read. The environment route also has a row in the table of routes (`env-feature`, one name, no empty name), so a call that skips the ops layer is refused too (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md). The IDM route has no row: its ids are deeper by design.
- **Only what can be undone is uninstalled.** An uninstall of an IDM feature is refused before any request, with the reason. The environment answers 409 for "busy", "already installed" and "already uninstalled"; each is a result (`outcome`), and a 409 with any other text is an error, never a guess.

## Consequences

- A caller that read the old array reads the rows with `source` `cloud`; `MIGRATION.md` says so. Nothing is removed in this change.
- A new source is a new outcome and a new source word, not a new function per caller.
- The scope of the features API is among the default scopes of a service account, so an account without it costs one more token request per fresh token.
- The status words of the environment are not an enum: an unknown word passes through and a wait ends at a timeout, not by guessing.

## Alternatives considered

- Merge the two lists into one array and drop what failed: a caller could not tell "no features" from "not allowed", the flaw that the record on refusals names.
- Give the IDM features a status of `installed` from the installed version: a made-up value that the platform does not say, and the first one that is wrong is a bug report against the platform.
- One id check for both sources: an IDM id with slashes would be refused, or an environment id with a slash would pass.
