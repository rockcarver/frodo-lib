---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
seal: sha256-g1:76e7ceb361f3fcba48d20db9ca72fa94b20765c2cf724e8918da3680c53225bb
---

# A finding is found by searching its id, and the lookup reads only what the id can name and never makes a baseline

## Context and problem statement

A person or a program quotes the id of a finding and wants that finding, not a scan of the realm. An id is a cut of a SHA-256 digest, so it cannot be decoded, and [the id is made by one function](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0026-a-security-finding-id-is-made-by-one-function-from-its-component-check-realm-and-subject.md) so that it can be worked out for any component, check, realm and subject. A scan reads every source of every check, and `findingIds` of a scan only filters what the scan made. A lookup that is cheaper than a scan must still return what the scan returns, and must not take a partial run for a statement about the realm, which [the baseline](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0027-a-security-baseline-matches-a-finding-by-its-identity-and-the-id-is-a-handle.md) would turn into resolved records.

## Decision

- **An id is searched, never decoded.** The family names the checks, the realm is given or listed, and the subject of a check is made from the realm or is an element of one list (the journeys, the OAuth 2.0 clients) that is read once for the search. A pair of a check and a subject whose digest starts like the typed digits is a candidate. A pair that shares the first 8 digits with a candidate and does not start like the typed digits is a partner.
- **`frodo.security.find(id, options)` reads only the sources of the checks of the candidates and the partners,** once each. A source is read for the subjects of the candidates when it honours a scope and every check that reads it takes one element at a time, and whole otherwise. What the search read of a list is handed on, and is not read again.
- **The engine of the scan evaluates them together,** in the order of the catalogue, so that a finding gets the id that a scan gives it, the longer one included. The longer id that the search guesses for a candidate is never printed, because whether a pair is a finding is not known until it is evaluated.
- **The result says that it is scoped.** It has the findings with the status that the identity of each has in the baseline that was given, the checks, realms and sources that were evaluated, and the coverage. It has no baseline, no next baseline, no resolved record, and no statement about a subject or a check that was not evaluated. A record of a baseline is never evidence of a finding: a subject that is gone is not found.
- **An id that names nothing is `not-found` after the lists were read.** It never leads to a scan. A list that was cut, a read that reached its limit, an unreadable source or a read that did not answer in `timeoutMs` makes `coverage.complete` false, and a `not-found` then means not found in what could be read.
- **An id, a realm or an input that cannot be searched is a refused result,** with a fixed sentence that holds nothing of what was typed, and nothing is read. The policy and the deployment are options with the defaults of a scan, and the same catalogue is loaded for both.
- **`findingIds` stays a filter of the findings of a scan,** documented as one, and `find` is the lookup.

## Consequences

- One id costs the lists of its family and the sources of its checks, not the realm. A journey id reads the pages and the inner evaluators of every journey, because the callers of a journey are found in them, and the gates of the journeys of its closure, and of every journey when the read is widened (a cycle of two journeys or more in the closure, or a chain longer than the analysis follows), so that it reads no more than a scan.
- The result of `find` is not a scan and not a baseline, so no caller can accept or prune from it. A caller that wants a baseline still scans.
- A change of the engine, of the id recipe or of the baseline comparison is covered by one test that, for every finding of a scan, finds it by its id and compares it deeply.
- A search over a realm with more than the bound of subjects is incomplete and says so.

## Alternatives considered

- A scan filtered by `findingIds`: correct and costly, and its callers cannot tell a lookup from a scan.
- A table of ids kept from the last scan: stale as soon as the tenant changes, and it would make a record of a baseline evidence.
- An id that can be decoded (the subject in it): changes every id, and puts subject names in tickets.
