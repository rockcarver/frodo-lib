---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1494
seal: sha256-g1:8d73f142457f67759467495817b2d3508385105fcf4a3bd503ee30ad80d39a6a
---

# The security policy is checked strictly, and keys of your own stand under the namespace of your layer

## Context and problem statement

Checks take their limits and algorithm lists from the policy. A list that was given as an object, or a key with a typing mistake, was accepted and ignored, so a run could find less than its operator meant it to.

## Decision

- **The policy of a run is the defaults, then the values of the profile, then the policy of the call.** Lists replace.
- **A value has the type of its default.** A list is a list of different, non-empty texts within fixed bounds.
- **A key that the defaults do not hold is refused** in a section of the library, and at the top unless it is the namespace of a layer of the call, where a customer keeps keys of their own.
- **A removed entry of a default list is applied and reported** in the scan report (`policyChanged`).
- **A call that writes refuses with a text that names no key of the caller.**

## Consequences

- A policy file that held a stray key is now refused and says which key; it is removed or moved under a namespace.
- A new key of the library is a new default, so an older policy file stays valid.

## Alternatives considered

- Ignore unknown keys and warn: a warning is not read in a pipeline.
- Refuse only unknown keys inside sections: a misspelled section would still be ignored.
