---
status: proposed
date: 2026-12-29
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
  - src/mcp/**
issues:
  - rockcarver/frodo-lib#1327
---

# A security mitigation is assisted or manual, and a check of a customer layer is assisted only when its layer and the run allow it

## Context and problem statement

A mitigation that the library works out from a script leads to a change of a tenant, also when a person approves it. A check of a customer layer is data that someone else may have written, so its script is not trusted because the file is there. The names `guarded` and `automatic` did not say what the person gets.

## Decision

- **There are two strategies.** `assisted` has a script, so that its writes can be worked out for the person who approves them. `manual` is made by hand. No mitigation is applied without a person's approval.
- **A mitigation of a check of a customer layer that is not `manual` needs two opt-ins:** the layer says `allowMitigations: true` and the run says `allowCustomMitigations: true`. Only the value `true`, held by the object itself, counts.
- **Without both, the check still finds and its mitigation is a manual plan** that says why. Such a plan holds no write.
- **The bundled checks need no opt-in.**
- **The opt-ins never let the library write.** A check of a customer layer is never written, whatever they say (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0044-a-security-mitigation-is-written-only-by-an-allow-listed-writer-to-a-deployment-that-its-row-was-shown-on-journaled-before-the-write-and-read-back-after-it.md, the writer record).
- **A validation of a catalogue reports a layer without the opt-in** and simulates the rest, since a validation writes nothing.
- **A caller that cannot be trusted to weaken nothing gives no opt-in:** MCP takes no layer and no opt-in (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0034-a-security-capability-on-mcp-takes-a-fixed-list-of-inputs-returns-a-bounded-view-and-writes-nothing.md, a fixed list of inputs).
- **A former name allows nothing** and is refused or reported with the name that replaced it.

## Consequences

- A check file that holds a single check has no layer member, so its mitigation is a manual plan until it is put into a layer.
- A plan with writes for a check of your own is made only for a caller that asked twice, and applying it stays with that caller.
- A third strategy is a new decision.

## Alternatives considered

- An opt-in only for a strategy that changes a tenant without approval: no such strategy exists, and `guarded` needed none.
- Keep the old names as aliases: the security commands are experimental, and an alias would have to say what it allows.
- Refuse a check without the opt-in: it would stop finding, which hides a flaw.
