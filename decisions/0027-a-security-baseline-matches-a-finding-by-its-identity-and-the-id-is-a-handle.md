---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
seal: sha256-g1:89e9ea40d260e8675709fdbc033d64c0c3c50aa6cc21e7f6b3bf0054a7feb328
---

# A security baseline matches a finding by its identity, and the id is a handle

## Context and problem statement

A baseline file keeps one record for each finding, and it used to find the record of a finding by its key, the finding id. That id is made from a recipe that [may change](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0026-a-security-finding-id-is-made-by-one-function-from-its-component-check-realm-and-subject.md), and it is made longer when two findings of one run would share it. A match that reads the id loses the acknowledgements of a baseline whenever the id changes, and takes a longer id for a new finding. What a finding is does not change with its id.

## Decision

- A record is about a finding when the two have one identity: the same component, check, realm (in its canonical form, so `alpha` and `/alpha` are one realm, case is kept, and no realm is never the root realm), subject type and subject id as the finding shows it (cut, with the user info of URLs masked). The identity is one JSON list of those five texts, so that no text in them can be taken for a separator, and nothing is normalised. One function makes it. No other code and no test writes it out, and a test guards that.
- A comparison, the resolving and pruning of records, and the check of a baseline file match by identity and by nothing else. The finding id is a handle: a label for a person to quote and the selector that names one finding, and the key that the next baseline files each record under. No code reads a key to decide whether a record is about a finding. `accept` takes the key of one record, by equality.
- Two findings of one identity cannot be told apart. Each is reported as new and fails like a new finding, none is written, and a record of that identity is neither changed, acknowledged, resolved nor pruned. A baseline in which two records are about one finding is refused with a fixed text that names no check, subject or key.
- A key is never given to two records, and a record is never replaced by a key. When the key that a record asks for is taken, the finding that is written keeps it and the other record is filed under the text of its identity.
- The records of a baseline are in the order of the UTF-16 code units of their keys, so that one file is written in every locale. A key that a file holds is never the name of a member of a result.
- The baseline file keeps its schema and gains no member for this rule.

## Consequences

- A change of the id recipe, or a longer id for a colliding finding, loses and reopens nothing. An id that a ticket quotes may stop naming its finding: the library does not find it, and a refresh of the baseline files the record under the new id.
- Two findings whose subject ids are cut or masked to one text are one identity. They are not written and not accepted until the data is told apart. An acknowledgement holds only for the evidence it was given for, which bounds what a crafted id can hide.
- A baseline with two records of one finding, which a version that matched by id could write, is refused and has to be created again.
- Whoever reads a key as a name of a finding breaks this rule. The write path of a mitigation still finds the live finding by the digest behind the id within one run, and moving it to the identity is a decision of its own.

## Alternatives considered

- File every record under the text of its identity and keep the handle in a new member: a key is unique by construction, but the file changes shape, and an older reader takes a newer file for all new findings.
- A new schema number: an older reader refuses a new file loudly, but every reader of the file has to change at once.
- A digest of the whole subject id on findings whose id was cut or masked: ids stay distinct, but findings and records gain a member and another value to guess.
