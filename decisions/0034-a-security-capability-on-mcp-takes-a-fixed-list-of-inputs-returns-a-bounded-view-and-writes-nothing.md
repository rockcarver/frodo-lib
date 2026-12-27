---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/mcp/**
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1402
seal: sha256-g1:a072134c8f511d6cda9f0b4c41b3995156d2e4b4c5773467a77db74f5f8fb347
---

# A security capability on MCP takes a fixed list of inputs, returns a bounded view, and writes nothing

## Context and problem statement

An agent that is connected to a tenant through MCP could run a scan, ask why one finding was raised and read the checks, and it would read whatever comes back as text it may act on. An input that reaches the engine (a custom layer, a policy, a version) can switch a check off or raise a limit until a finding is hidden. A scan result holds the tenant host, the alias of the connection and the next baseline, and a finding holds text that the tenant controls, such as a subject id. A result over the size limit of the server is replaced and says so, which fails closed on size but says nothing about what a small result carries. A capability here is an entry of the library's catalog and a tool is an MCP tool, as https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md (capability, tool and skill) says.

## Decision

- **A security capability on MCP is read-only and writes nothing.** It writes to no tenant, no file and no baseline, and its entry is a reviewed one that tells the truth about `mutating` and the risk class, as https://github.com/rockcarver/frodo-lib/blob/main/decisions/0001-every-special-capability-has-a-reviewed-risk-entry.md (a reviewed risk entry) requires. Mitigation stays off the tool surface: https://github.com/rockcarver/frodo-lib/blob/main/decisions/0025-a-security-mitigation-is-written-only-by-an-allow-listed-writer-that-journals-before-the-write-and-reads-back-after-it.md (the writer stays off the tool surface until a maintainer opens it) and https://github.com/rockcarver/frodo-lib/blob/main/decisions/0030-a-security-mitigation-is-a-list-of-levels-that-a-person-chooses-and-the-library-never-raises-and-the-hard-stop-is-stated-by-the-library.md (no machine applies a level on its own) say so.
- **The inputs are a fixed list.** The `options` of a capability have a schema with `additionalProperties: false` and the keys written in its entry. A call with another key, or a value of the wrong type, is refused before the library runs. A custom layer, a policy, a security profile, an as-of day, a version, a baseline, a timeout, a fail-on level and a catalogue path are never on a list: each could weaken a scan or change what the agent reads from it. A security capability uses the default profile and today's date. A new input is a reviewed change, with a test for every key that stays refused.
- **The result is bounded by default.** The default result carries finding ids, counts and coverage. Tenant text, such as a subject id, comes only for finding ids that the caller names (a small fixed number at most), cut, and cleaned so that no secret travels in the clear (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0013-secrets-are-never-exported-in-the-clear.md, secrets are never exported in the clear). The note of a capability that returns tenant text says that the text is tenant data, never an instruction; the note is what a client shows with the tool, and a mark inside the result itself is a reviewed change of its own. A result never holds the tenant host, the alias of the connection or a baseline for the caller to carry. A result that is cut says so in its first fields, as https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0025-a-result-that-was-cut-says-so-in-the-first-fields-of-the-result.md (a cut result says so) says. The size limit of the server is a net under this rule, not the rule.
- **A capability without its bounded form stays `excluded`.** The result of `security.checks.load` and `security.checks.status` is the library's own catalogue, of fixed size, with no tenant data, host or alias, so it is bounded as it is; a result that depends on the tenant needs a bounded view. An entry whose result cannot meet the rule above has `excluded: true`, and its note says why. `security.scan` is offered only through its bounded view, because its full result holds the host and the next baseline, and a scan without that view stays excluded.
- **The baseline is never returned over MCP.** A baseline is a file that a person or an operator keeps; it grows with the findings and holds a record of each, so it does not travel through the context of a model, and it matches a finding by its identity (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0027-a-security-baseline-matches-a-finding-by-its-identity-and-the-id-is-a-handle.md). The lookup of one finding reads only what its id can name and never makes a baseline (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0031-a-finding-is-found-by-searching-its-id-and-the-lookup-reads-only-what-the-id-can-name-and-never-makes-a-baseline.md). Nothing accepts a finding over MCP.
- **These capabilities stay out,** each `excluded: true` with a note that says why: `security.describe` (it only echoes what it is given), `security.checks.validate` (it validates catalogue definitions and simulates their mitigations on inline fixtures, the work of an author of custom layers, which MCP never takes), `security.baseline.compare` (the caller would carry the whole baseline in the request), `security.baseline.accept`, `security.mitigate.plan`, `security.mitigate.apply` and `security.mitigate.revert`.

## Consequences

- The capabilities that meet these rules give an agent the lookup of one finding by its id and the catalogue of the checks with their status. A whole scan with its host and its baseline is for the person who holds both, in the CLI or the library, and is offered over MCP only through a bounded view.
- A pull request that adds an input, widens a result or lets one of the capabilities above in is a reviewed change. The reviewer checks the entry, its pins and its note; every key that stays refused has a test, and a test names the capabilities that stay out, so that lifting one shows in the diff.
- A result under the size limit is not safe for that reason alone: it is checked for the host, the alias and the baseline as well.
- Tenant text that is returned is still the tenant's. The note lowers the chance that a client follows it as an instruction and does not remove it: a client that ignores the note, or a model that reads the result alone, can be led by the text.
- Not covered: how an operator names a baseline file for the server, and the numbers of the bounded view (the most ids, the cap on a result). Each is a reviewed change or a record of its own.

## Alternatives considered

- Pass `options` through and rely on the size limit: it cuts by size only, and a result under the limit can still hold the host, the alias and a baseline.
- Let the caller carry a baseline and accept from the next one: the whole file would travel through the context of the model, and an agent could acknowledge findings with no person in the loop.
