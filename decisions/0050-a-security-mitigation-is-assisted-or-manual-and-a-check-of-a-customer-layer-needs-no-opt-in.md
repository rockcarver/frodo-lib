---
status: proposed
date: 2026-12-29
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
---

# A security mitigation is assisted or manual, and a check of a customer layer needs no opt-in for either

## Context and problem statement

The names `guarded` and `automatic` did not say what the person gets. A check of a customer layer had to be allowed twice, by its layer and by the run, to show the change that a mitigation of it would make, although the library never writes such a change.

## Decision

- **There are two strategies.** `assisted` has a script, so that its writes can be worked out for the person who approves them. `manual` is made by hand. No mitigation is applied without a person's approval.
- **A check of a customer layer is planned as a bundled check is.** No option of a run and no member of a layer is needed to see its mitigation. Its plan carries a warning that says to review the definition.
- **The library never writes for a check of a customer layer** (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0044-a-security-mitigation-is-written-only-by-an-allow-listed-writer-to-a-deployment-that-its-row-was-shown-on-journaled-before-the-write-and-read-back-after-it.md, the writer record). The origin of a check is what the loader says, never what the check says of itself.
- **A former strategy name is refused** with the name that replaced it, and the check is not loaded.
- **A third strategy, or an opt-in for a mitigation, is a new decision.** An opt-in is weighed when the library could write what it allows.

## Consequences

- A plan of a check of a customer layer can hold the writes that its script resolves to, and a caller that applies them on its own is outside what the library guards.
- A layer or a call that holds the option or the member of an earlier version behaves as without it.
- A caller that shows a plan shows the warning of a custom check with it.

## Alternatives considered

- Keep an opt-in for mitigations that are not `manual`: the library does not write them, so it only hid the steps from the person who makes the change.
- Keep the old strategy names as aliases: the security commands are experimental.
