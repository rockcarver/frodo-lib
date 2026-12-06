---
status: proposed
date: 2026-12-05
decision-makers:
  - maintainers
applies-to:
  - src/ops/ScriptOps.ts
  - src/ops/NodeOps.ts
  - src/ops/internal/EsvPlaceholderPrecondition.ts
issues:
  - rockcarver/frodo-lib#1253
  - rockcarver/frodo-cli#1625
repos:
  - rockcarver/frodo-cli
  - rockcarver/frodo-lib
---

# A script that names an ESV placeholder is written only when the tenant holds that ESV

## Context and problem statement

The platform documentation says that a script that references an ESV that does not exist, even in a comment, can lead to system errors (https://docs.pingidentity.com/pingoneaic/tenants/esvs-scripting.html). When this was decided, on 2026-12-05, a custom node script with the example placeholder `&{esv.example.name}` in a comment had been imported by frodo while that ESV did not exist, and the tenant then answered 503 to every login: with AM down no client can log in, so frodo cannot repair it. That report is the one proof that the placeholder is resolved inside script text; it was not reproduced on a tenant for this record, which therefore stays `proposed` until it is. The library wrote the text without looking at it.

## Decision

- **Refuse before the write.** Before the text of an AM script or of a custom node script is written, the library finds the `&{esv.<name>}` placeholders in the whole text, comments included, and refuses the write if one names an ESV that the tenant does not hold. The error says which placeholder and which ESV id (`esv.example.name` is `esv-example-name`), never a value, and never names an option of a client.
- **The documented mapping, and no other.** A placeholder names the ESV whose id is the name with each `.` written as `-` (`esv.a.b` is `esv-a-b`). Nothing else is folded: not the case, not `_`, and not a `-` typed in the name, so `&{esv.a-b}` is refused even when `esv-a-b` exists. When no ESV has the id but one with a similar spelling does, the refusal names that id as a hint (ids only, never a value).
- **A narrow check.** A placeholder with a default (`&{esv.x|default}`), a name outside `esv.`, and a bare `esv.x` are not checked. A text without a placeholder makes no request. A secret that exists but placeholders may not use is refused, because the platform does not give it to placeholders. An ESV that exists but is not applied yet is a notice and the write goes on. A deployment that has no ESV API (not a Cloud tenant) gets a notice and the write goes on; a deployment type that is not known is asked like a Cloud tenant and refused when the lists cannot be read.
- **A failed read refuses.** When a Cloud tenant's ESV lists cannot be read (a missing scope, an error), the write is refused with a code of its own, because a failed read is not "no ESVs" (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0024-a-read-does-not-hide-a-refusal-and-the-export-skips-it.md: a read does not hide a refusal).
- **One override.** The state option `allowUnresolvedEsvPlaceholders`, off by default, set by the caller on each state and never read by the library from the environment or a file. A client offers it as one shared option, separate from the one that only changes an exit code. The MCP server carries it into its per-request instances, and only the person who starts the server can set it, never a tool.
- **One place.** One precondition in the ops layer, called where the text reaches the api layer, and one cache of the ESV list that every write of an ESV clears. A test reads the sources and fails for a new import, dynamic import or re-export of the api functions that write the text or an ESV, in a file that does not call them; a raw request to the same routes is not followed.

## Consequences

- An import that names a missing ESV fails by default, as a failed item of its run; the other items go on (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md: a refused script is a failed item).
- A Cloud tenant whose ESV lists cannot be read refuses every script that has a placeholder until the override is used.
- The check costs two reads, kept for ten seconds, a failed read as well: one failing request refuses every script of a long import for that time, and an ESV removed by another process stays present for as long.
- It cannot catch an ESV deleted later, text written by other tools, or the forms it does not check (a bare `esv.x`, node and service config, IDM config, raw config).
- Only the `script` field is read. The properties, display name and description of a custom node, and the name and description of an AM script, are not (a decision to scan script bodies only).
- The grammar of the platform's reader is not measured, so these forms are not checked and are listed as unverified: blanks inside the braces (`&{ esv.a }`), upper case (`&{ESV.a}`), a name split by a line break, and a placeholder that is not closed (`&{esv.a`).
- A placeholder written inside the default of another is not checked, so a missing inner target is not caught. A default that is not closed by the end of its line does not hide the placeholders after it: they are checked.
- A full import declares the variables and secrets of its data until their own steps are done, by what the data holds and not by what the import achieves. A custom node of that import is written before them, on the promise that they follow, and stays written if they fail; the scripts of the realms come after and are checked against the tenant.
- This is a behaviour change of the prerelease line, recorded in MIGRATION.md of each repository.

## Alternatives considered

Warn only: the failure shows at the next start, and a warning in a long import or an agent run is not acted on. Scan in the request layer: it sees every body, including config that holds placeholders on purpose, and puts logic in the api layer. Skip comments: the platform reads comments too. Probe after the write: by then AM is already down.
