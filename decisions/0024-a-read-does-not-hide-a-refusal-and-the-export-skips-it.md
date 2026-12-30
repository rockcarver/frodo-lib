---
status: accepted
date: 2026-12-16
decision-makers:
  - maintainers
applies-to:
  - src/ops/**
issues:
  - rockcarver/frodo-lib#1114
  - rockcarver/frodo-cli#1264
seal: sha256-g1:072b1a7eb6854e25a9e266be8571b84b953b443492a62137be4fac0659862afc
---

# A read does not hide a refusal, and the export skips it

## Context and problem statement

PingOne Advanced Identity Cloud answers some requests with HTTP 403 and the text "This operation is not available in PingOne Advanced Identity Cloud.": the deployment does not offer the thing (for example the SAML2 providers, the agents or the OAuth2 clients of the root realm of a tenant), which is not the same as having none. The rule was written down only as text, in the TSDoc of `getResult` (`src/utils/ExportImportUtils.ts`) and in `MIGRATION.md`: an export of everything skips what the deployment does not offer. Several reads carried that skip themselves and answered an empty list or `null`, so a caller that decides on the list (a delete of the circles of trust that name no provider, a reference that is reported as missing, a picker) could not tell "refused" from "none". The same reads returned an odd value for an answer that is not a page at all, and the first page of a list that says it is cut. When this was decided, on 2026-12-04, the newer reads (the circles of trust, the read of one CIMD profile) already threw, and the exports skip; the list of CIMD profiles first asks whether the realm offers the type, and answers an empty list if it does not.

## Decision

- **A read never turns a refusal into an empty result.** This holds for the answer "not available", for an answer that is not a page of what was asked for (an empty text, a login page, an object where a list is meant) and for a page that says it is cut (a paged results cookie, or more results remaining). A page whose `result` is an empty array is believed: the realm holds none.
- **The answer "not available" is thrown as a `FrodoError` with the code `OPERATION_NOT_AVAILABLE`.** The error of the request stays in `originalErrors`, as it does under `INSUFFICIENT_SCOPE`, so `httpStatus` and `httpMessage` stay readable. A wrapper does not copy the code: a caller looks through `originalErrors`.
- **One recogniser decides what that answer is** (`isOperationNotAvailable`, `src/utils/OperationNotAvailableUtils.ts`): a 403 with the exact text, as the request layer raises it or as a `FrodoError` copied it from the one error that it wraps (the raw answer is looked for at that first level only, never in an error that wraps several), or the code at any depth when every error that an error wraps carries it, so an error that wraps the refusal and another failure is not skipped. Nothing else is skipped: not another 403, not a 404, not a failure of the network, not a credential that lacks a scope. No function writes the comparison again.
- **The skip belongs to the caller that wants it,** says so in its TSDoc and writes a debug line that names the operation and the request: an export, the bulk helper `getResult`, a collector of references or of dependencies, a pull (a finding of the kind `notice`).
- **A caller that decides on what it read lets the error through:** a delete of everything deletes nothing and throws the code, and the read of one object throws it; a function that wraps what it reads puts the code on its own error or leaves it in the chain that it nests.
- **A function that answers a question never throws this code, it answers no** (`isAgentTypeOffered`, `isCIMDProfileAvailable`).
- **Two swallows stay, by decision, and are not covered here:** a 404 that means "no such thing" is each function's own rule, and `readSocialIdentityProviders` still answers an empty list for any 403 that a service account gets in the root realm of a Cloud tenant (`MIGRATION.md` names it).

## Consequences

- A new read needs no check of the status: it wraps its failure and the code follows. A new export that wants the skip goes through the same helper, and a reviewer rejects a copy of the comparison.
- The command line tells "not offered" from "none" and chooses what to show; the library only states the fact. The command line has to know the new code (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0001-library-is-the-brain-cli-is-a-thin-wrapper.md, the library is the brain).
- Changing a function from the swallow to the throw is a `MIGRATION.md` item. This record supersedes nothing: the text in the TSDoc of `getResult` and in `MIGRATION.md` stays true.
- A read that fails where it used to answer an empty list may surprise a caller that relied on it; the TSDoc of every such read says so.

## Alternatives considered

- A strict read next to each lenient read: two contracts for one thing, and the unsafe one is the one that a caller gets by omission.
- An option on each read that turns the swallow off: the same flaw, and a typo in a flag is a silent regression.
- One code for each feature: about ten names that never change, and the recogniser would need the list.
