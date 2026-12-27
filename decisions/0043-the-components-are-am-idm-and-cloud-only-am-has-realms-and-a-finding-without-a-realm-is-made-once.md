---
status: proposed
date: 2026-12-26
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1494
---

# The components are am, idm and cloud, only am has realms, and a finding without a realm is made once

## Context and problem statement

Findings are not all about a realm of Access Management: the access rules of Identity Management belong to the whole environment, the Cloud Environment has settings of its own, and Access Management has settings for all realms. A baseline that does not know a component refuses the whole file, so the words are chosen before the first release.

## Decision

- **A finding and a baseline record name their component:** `am`, `idm` or `cloud` (Cloud Environment), taken from the source of the check.
- **Only `am` has realms.** A finding of another component has no realm member, and no realm stands for it. A finding about the whole of Access Management is an `am` finding with no realm, and it is never read as one of the root realm.
- **A record without a realm is never resolved or pruned by a run that names a realm.**
- **A run of several realms reads what has no realm once,** so that it is reported once. That is the composition of the caller of the library.
- **A check of a tenant-wide setting is bundled only when the setting can be tested;** an advisory is an annotation of a check through its documentation, never its reason: no vulnerability database, version matching or feed, and no identifier in a check id or a record.

## Consequences

- A later component is a new word, which an older library refuses in a baseline.
- The mitigation of a finding without a realm is not offered until a writer for it exists.
