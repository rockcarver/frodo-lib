---
status: superseded by 0044
date: 2026-12-16
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
seal: sha256-g1:ea1d2ccd6176229a403a22ac70e59a97a53acaec51676f4f11937f0798d308b9
---

# A security mitigation is written only by an allow-listed writer that journals before the write and reads back after it

## Context and problem statement

A scan only reads, but a mitigation changes the configuration of a tenant, mostly by sending back a whole object, and a wrong change can weaken a control or lock people out. Writers for several sources will follow one another, and each is written by a different person on a different day. If every writer decides for itself what it checks, what it records and how it proves the result, the first one that cuts a corner is the one that does damage.

## Decision

- **A write is made only if it is on the list.** The list (`ALLOWED_SECURITY_WRITES`, `src/ops/security/Writers/index.ts`) holds rows of a bundled check id, one property path, the value the property has and the value it is given. It is read by check, path and value, never by source, and a check of a customer layer is never written. A new row is a reviewed change with its own tests.
- **Every write goes through the same steps, in this order, and any step that fails stops that write:** the environment is a Cloud tenant that says exactly `immutable: false` and `locked: false` (anything else, a failed request included, refuses, and the question is asked again for every call); the plan is made again from a fresh read by the code of `plan`, never from writes that a caller passes in; the caller's approval holds the digest of the raw writes and of the confirmation messages that were shown; the journal entry is saved as `pending` before the request, and a journal that cannot be saved means no request.
- **A write changes exactly the planned property.** The body is the object that was just read with that one property set; a secret that would travel in the clear refuses.
- **After every write the object is read again and compared in every path, the top-level `_rev` excepted (the platform may change it when it stores).** A difference anywhere else, the planned property included, is `unexpected`: it is reported by path and never by value, the run stops, and nothing is restored automatically. The check is run again on the read-back, and the finding must be gone.
- **A journal holds the changed properties and nothing else.** It never holds a whole object, and it refuses a value that the limits of a report would change (a URL with user info, a bearer credential, a value over the limits); an entry is made only from a write on the list (the builder refuses any other), so the other values it holds are those of a row. A revert writes the old value back only while the property still has the value that was written, and only for the inverse of a row of the list: the journal is data that the caller hands back, so what an entry says is not enough.
- **What happens to a write is a result, not an error.** Only a wrong argument throws.
- **A method that writes has a reviewed capability entry of the highest risk class and stays off the tool surface until a maintainer opens it.**

## Consequences

- A new writer is one row, one writer for its source and a fake tenant that serves the requests, so that the order of the requests and the body are asserted without a real tenant.
- A whole-object write without `If-Match` cannot see a change that someone else made between the read and the write, and the read-back reads our own write. A writer sends `If-Match` where the platform offers it, and its documentation says so where it does not.
- A read-back that differs leaves the tenant as it is for a person to repair, with the journal as the account of what was sent.
- Every write costs two reads, a journal save before and one after, and a person's approval.

## Alternatives considered

- A list by source: a customer layer on the same source could write another property through it.
- A journal written after the request: a crash between the two loses the undo.
- Restoring automatically after an unexpected read-back: a second blind write on a state that is not understood.
- An approval of the fingerprint only: a changed parameter or policy changes the writes under the same approval.
