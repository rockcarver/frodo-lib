---
status: proposed
date: 2026-12-26
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
---

# A security change is made to a Cloud tenant that says it accepts one, or to a ForgeOps or Classic deployment only for a row shown there and only after a person accepted what the deployment cannot say

## Context and problem statement

This record adds to [the writer record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0025-a-security-mitigation-is-written-only-by-an-allow-listed-writer-that-journals-before-the-write-and-reads-back-after-it.md) and does not replace it: the rule for a Cloud tenant stays exactly as that record says it. A ForgeOps or Classic deployment answers nothing that says whether it accepts a direct change, and a later deployment of its configuration may undo one.

## Decision

- **A Cloud tenant is asked as before.** Its environment information must say that it is neither immutable nor locked, or nothing is written.
- **A ForgeOps or Classic deployment is asked too, and an answer shaped like a Cloud tenant rules over the connection.** An answer with an `immutable` or `locked` member of its own is refused, and the person connects again. No answer, a failed request and any other answer do not refuse.
- **A row of the list of writes names the types of deployment that its write has been shown to work on.** A row that names none is a Cloud tenant only. The row is looked at before any request, so that a type that no row names gets none. A type joins a row only in a reviewed change that carries the evidence of the write, of its revert and of the reads that they need on a deployment of that type.
- **A person accepts what the deployment cannot say, once for each approval.** The plan of a change for a ForgeOps or Classic connection carries one confirmation of the library that says that the deployment does not report whether it accepts direct changes and that the change can be lost if its configuration is deployed again from another source. The approval is bound to it, and a check file can neither leave it out nor reword it. A revert asks the gate again and adds no confirmation: it writes back a value that the person saw.
- **Every other type of deployment is refused** with no request.
- **Nothing is remembered.** The environment is asked again for every finding and for every journal entry.

## Consequences

- No write is made to a ForgeOps or Classic deployment until a row names it, and no row does until this record is accepted.
- The type of a deployment is what the connection says, and the detection of it falls back to Classic. The answer shaped like a Cloud tenant is the one guard against a Cloud tenant that is connected as another type.
- The confirmation is a question and not a refusal: a command may let a person answer it ahead, and never answers a refusal.

## Alternatives considered

- Refuse ForgeOps and Classic altogether: the people whose configuration has no promotion step that could refuse a change are left without the containment.
- Take a claim of the connection profile that the deployment is writable: a claim that is remembered goes stale.
- Trust the read-back alone: it proves what is stored, not that it stays.
