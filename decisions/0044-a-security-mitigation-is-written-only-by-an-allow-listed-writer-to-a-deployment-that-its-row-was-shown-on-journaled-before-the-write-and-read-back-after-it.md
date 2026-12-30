---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
supersedes:
  - 0025
seal: sha256-g1:5df27c49cd97fdc31215a1931e6bdce16713f5ab9843d274bfeb1f1c1deb0b6e
---

# A security mitigation is written only by an allow-listed writer, to a deployment that its row was shown on, journaled before the write and read back after it

## Context and problem statement

A scan only reads, but a mitigation changes the configuration of a deployment, mostly by sending back a whole object, and a wrong change can weaken a control or lock people out. Writers for several sources follow one another, each written by a different person on a different day. [The writer record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0025-a-security-mitigation-is-written-only-by-an-allow-listed-writer-that-journals-before-the-write-and-reads-back-after-it.md) allowed a Cloud tenant only. A ForgeOps or Classic deployment answers nothing that says whether it accepts a direct change, and a later deployment of its configuration may undo one. This record replaces that record: it keeps every rule of it and changes the step of the environment.

## Decision

- **A write is made only if it is on the list.** The list (`ALLOWED_SECURITY_WRITES`, `src/ops/security/Writers/index.ts`) holds rows of a bundled check id, one property path, the value the property has and the value it is given. It is read by check, path and value, never by source, and a check of a customer layer is never written. A new row is a reviewed change with its own tests.
- **A row names the types of deployment that its write was shown to work on;** a row that names none is a Cloud tenant only. A type joins a row only in a reviewed change that carries the evidence of the write, of its revert and of their reads on a deployment of that type. The row is looked at before any request, so a type that no row names gets none, and any type other than Cloud, ForgeOps and Classic is refused.
- **Every write goes through the same steps, in this order, and any step that fails stops that write:** the environment is asked, every time, with no memory of an earlier answer: a Cloud tenant must say exactly `immutable: false` and `locked: false` (anything else, a failed request included, refuses), and a ForgeOps or Classic deployment must not answer with an `immutable` or `locked` member of its own (such an answer is a Cloud tenant connected as another type, and refuses); the plan is made again from a fresh read by the code of `plan`, never from writes that a caller passes in; the caller's approval holds the digest of the raw writes and of the confirmation messages that were shown; the journal entry is saved as `pending` before the request, and a journal that cannot be saved means no request.
- **A person accepts what a ForgeOps or Classic deployment cannot say, once for each approval.** Its plan carries one confirmation of the library: the deployment does not report whether it accepts direct changes, and the change can be lost if its configuration is deployed again from another source. The digest binds it, and a check file can neither leave it out nor reword it. A revert asks the environment by the same rule and adds no confirmation.
- **A write changes exactly the planned property.** The body is the object that was just read with that one property set and its top-level `_rev` left out, which Access Management refuses in a body of the authentication settings; a secret that would travel in the clear refuses.
- **After every write the object is read again and compared in every path, the top-level `_rev` excepted (the platform may change it when it stores).** A difference anywhere else, the planned property included, is `unexpected`: it is reported by path and never by value, the run stops, and nothing is restored automatically. The check is run again on the read-back, and the finding must be gone.
- **A journal holds the changed properties and nothing else.** It never holds a whole object, and it refuses a value that the limits of a report would change (a URL with user info, a bearer credential, a value over the limits); an entry is made only from a write on the list. A revert writes the old value back only while the property still has the value that was written, only for the inverse of a row of the list, and only on a type of deployment that the row names: the journal is data that the caller hands back, so what an entry says is not enough.
- **What happens to a write is a result, not an error.** Only a wrong argument throws.
- **A method that writes has a reviewed capability entry of the highest risk class and stays off the tool surface until a maintainer opens it.**

## Consequences

- A new writer is one row, one writer for its source and a fake tenant that serves the requests, so that the order of the requests and the body are asserted without a real tenant.
- A whole-object write without `If-Match` cannot see a change that someone else made between the read and the write, and the read-back reads our own write. A writer sends `If-Match` where the platform offers it, and its documentation says so where it does not.
- A read-back that differs leaves the deployment as it is for a person to repair, with the journal as the account of what was sent.
- The type of a deployment is what the connection says, and detection falls back to Classic: the answer shaped like a Cloud tenant is the one guard against a Cloud tenant connected as another type, and a ForgeOps or Classic connection whose request for the environment fails is not refused by this step.
- Every write costs two reads, a journal save before and one after, and a person's approval.

## Alternatives considered

- A list by source: a customer layer on the same source could write another property through it.
- A journal written after the request: a crash between the two loses the undo.
- Restoring automatically after an unexpected read-back: a second blind write on a state that is not understood.
- An approval of the fingerprint only: a changed parameter or policy changes the writes under the same approval.
- Refusing ForgeOps and Classic altogether, or taking a claim of the connection profile that a deployment is writable: the first leaves those deployments without the containment, the second goes stale.
