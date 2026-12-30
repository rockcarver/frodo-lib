---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
seal: sha256-g1:39b10427b55f3d922cb8fa1d8b789180f96d3ff61fd25d360cae92935a216866
---

# A security write may change another object than the one its plan was made from, when the writer finds that one object by what the plan read and proves the change on it

## Context and problem statement

[The writer record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0044-a-security-mitigation-is-written-only-by-an-allow-listed-writer-to-a-deployment-that-its-row-was-shown-on-journaled-before-the-write-and-read-back-after-it.md) sends the object that was read with exactly one property set. Some checks look at an element of a list that the library derives, such as the record of one journey in the analysis of a whole realm, while the object that the platform stores, and that a write sends, is another one: the tree of that journey.

## Decision

- **A writer may name another object than the data of the plan.** The plan is made from the source as its check reads it, and the writer finds, for the element of the finding, the one object that it writes, by the name that the element has itself. A name that a request cannot carry as it is, is not written.
- **The object is read once more, and the change is made and proven on it.** What is sent is that object with exactly the planned property set, proven on the two objects and not on the plan. An object whose own name is not the name asked for, or a property that holds anything else than what the writer expects, writes nothing.
- **A journal entry keeps the subject, and a revert finds the object again by it.** The subject of an entry is the cut and masked text of the name, so a revert takes the one object that reads as that text, and refuses when there is not exactly one.
- **A revert takes that object only for an entry whose finding id is the id of a finding about it.** An entry that was pointed at another object does not hold its id.
- **A change that turned a journey off is reverted like any other change.** The property must still hold what the library wrote, and no further guard or approval is asked: a revert turns the journey on again.
- **What the check is run on after the write is derived from the object that was read back,** by the writer, and the finding must be gone from it.
- **Everything else of the writer record stands:** the list of writes, the environment, the approval, the journal before the request, the read-back of every path.

## Consequences

- A writer of this sort reads two objects for each write: the source that the plan is made from, and the object that it writes. The check that is run after the write does not read the source again.
- A change that someone makes to another property of the object between the two reads is kept, and a change of the planned property refuses the write.
- **Accepted risk: a revert can turn on a journey that a person meant to stay off.** A journal is data that a caller can write, and a journey that a person turned off again after the library did looks the same as one that the library turned off, so a stale or edited journal can turn it on. A caller that reverts asks the person about each entry, and may let the person answer ahead.

## Alternatives considered

- Make the plan from the stored object: the check then needs its own reading of the object and cannot agree with the scan.
- Read the source again after the write: it costs a second read of a whole realm and proves nothing that the read-back does not.
