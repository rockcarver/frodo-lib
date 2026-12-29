---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/AccessProfileOps.ts
  - src/ops/RequiredScopesOps.ts
  - src/ops/AuthenticateOps.ts
  - src/shared/Constants.ts
  - src/api/**
issues:
  - rockcarver/frodo-lib#1072
  - rockcarver/frodo-cli#1765
supersedes:
  - 0018
seal: sha256-g1:ae6686c1976bf8310e8ce1eb5e2fba871c6e23586df8db347811255bbe31dadb
---

# Access checks share one set of rules, and a chosen sign-in is never exchanged

## Context and problem statement

An interactive login on Cloud reaches less than a service account, so the library refuses a call that its session cannot make and reports what a session can do (the access profile). Two sets of rules would let the profile promise what the check refuses. A connection can also hold several credentials, one of the environment among them, and a call that needed more rights went on to another one, also when the caller had said which one to use.

## Decision

- **One rule set.** Whether a scope is covered, whether the exchange client accepts it, and whether the session can reach Access Management are decided in `src/ops/AccessProfileOps.ts` and `src/ops/RequiredScopesOps.ts`, and the profile and the pre-flight check use the same functions.
- **Facts about the built-in clients are measured constants with a date** (in `src/shared/Constants.ts` or in comments). The profile names what each statement is based on; a statement nobody measured is `unknown`, not `yes`.
- **Every scope an API module declares belongs to an area of the profile.** A test fails when a declared scope has no area, and when an area lists a scope no module declares.
- **A pre-flight refusal states a measured failure.** The library refuses before the request only what was measured to fail, and sends the rest to the server. A refusal is an `InsufficientScopeError`.
- **The defaults are measured for the built-in client only.** An explicit scope always wins, and a client the customer registered keeps what it always got.
- **Messages state facts and name no interface of a caller;** a caller recognises a condition by its error code.
- **A sign-in is chosen** when the caller forces a user login, overrides the credential or asks for the browser, or when the connection profile states a preference.
- **A chosen sign-in is not exchanged.** No other credential takes its place for a call that needs more rights or when a token is refreshed, and a service account of the environment does not take the place of the preference of the profile. Such a call fails with its own error; where the library refuses the call before it sends it, the error also says that a held credential was not used. A credential that the caller puts into the state comes before the preference of the profile.
- **Without a choice** the library may go on to a held credential with more scope, after a pre-flight refusal too, and says so when it does.

## Consequences

- A new API module that needs a scope outside the list of areas fails a test until the scope is classified.
- The measured constants go stale when the platform changes; the trackers for the requests to Ping (rockcarver/frodo-lib#1073, rockcarver/frodo-lib#1074) list what to re-measure.
- The profile is computed from the token and the state with no network call.
- A caller that chose a credential with few rights sees refusals where calls went through before, and chooses another one.

## Alternatives considered

- Documentation only, no profile: it goes out of date silently, and a caller cannot test against it.
- Probing the tenant at login: it costs requests and side effects, and answers for one tenant only.
- Asking before a switch of credential: the library does not prompt, and a script has nobody to ask.
