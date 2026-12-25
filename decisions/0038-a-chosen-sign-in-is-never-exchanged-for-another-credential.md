---
status: proposed
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/AuthenticateOps.ts
  - src/api/**
issues:
  - rockcarver/frodo-cli#1765
---

# A chosen sign-in is never exchanged for another credential

## Context and problem statement

A connection can hold several credentials, a service account of the environment among them. When a call needed more rights than the active one, the library went on to another one, also when the caller had said which one to use.

## Decision

- **A sign-in is chosen** when the caller forces a user login, overrides the credential or asks for the browser, or when the connection profile states a preference.
- **A chosen sign-in is the only one.** No other credential takes its place, not for one call and not when a token is refreshed. A call that needs more rights fails with its own error, which says that a credential that is held was not used.
- **Without a choice** the library may go on to another credential that is held, and says so when it does.

## Consequences

- A caller that chose a credential with few rights sees refusals where calls went through before, and chooses another one.
- The escalation that [record 0018](0018-the-access-profile-and-the-preflight-check-share-one-set-of-rules.md) mentions for a pre-flight refusal applies only when nothing was chosen.

## Alternatives considered

- Asking before the switch: the library does not prompt, and a script has nobody to ask.
