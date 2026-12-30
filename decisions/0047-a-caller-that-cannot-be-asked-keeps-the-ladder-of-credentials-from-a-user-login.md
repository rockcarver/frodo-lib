---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/AuthenticateOps.ts
  - src/shared/State.ts
seal: sha256-g1:3d616e079415c84c56f2ffa47e6a65c0b0e617b2c032fd0a26f93098be291eb7
---

# A caller that cannot be asked keeps the ladder of credentials from a user login

## Context and problem statement

Without a chosen sign-in, a call that needs more rights may go on to another credential that is held ([access checks and chosen sign-ins](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0038-a-chosen-sign-in-is-never-exchanged-for-another-credential.md)). A login with a user name and password can ask for a second factor. A caller that nobody can answer, such as a pipeline, could be asked all the same.

## Decision

- **The caller says whether a user login may be reached that way.** It is allowed unless the caller turns it off on the state.
- **Turned off, the ladder never goes on to a user name and password login,** whatever the credential in use and also after a token refresh. The other credentials of the ladder stay.
- **A refusal says so:** where the library refuses a call before it sends it, the error also says that a held user name and password were not used. A call that the server itself refuses fails with the server's answer alone.
- **A login that is made with a user name and password from the start is not affected,** and neither is a sign-in that was chosen.
- The library decides from the state alone. It reads no environment variable and no terminal for it: a caller knows whether someone can answer.

## Consequences

- A call that used to succeed by going on to a user login, also one without a second factor, fails for a caller that turned it off. That caller gives the held credential more rights or chooses the user login from the start.
- A new credential of the ladder that can ask a person for something is turned off by the same switch or gets its own.

## Alternatives considered

- Passing no callback handler: the login still sends the password before it finds that nobody can answer, and a direct user login would lose its second factor too.
- Never going on to a user login: it changes what works today for a person at a terminal.
