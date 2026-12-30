---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1428
seal: sha256-g1:5d2fd99bb2f7fb31c284d27c2b04e79f7a03c883292f02524c3a071c08a5454f
---

# A security baseline records the unguarded ways of a journey and what the check read, and only a new way or a higher risk reopens

## Context and problem statement

An accepted finding was told apart by a fingerprint of the path it showed. A rename reopened it, a second way to Success beside the accepted one did not, and a finding that was no longer reported was called resolved whether the tenant had changed or not. This adds to the identity of a record (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0027-a-security-baseline-matches-a-finding-by-its-identity-and-the-id-is-a-handle.md) and leaves it as it is.

## Decision

- **A record holds what it needs to be judged later, as digests.** For a journey it holds the wires of the ways to Success that no gate stops, those inside every inner journey on such a way included, also an inner journey that only other journeys may call. For every check it holds a digest of each thing that the check read. None of this is part of the identity, all of it is optional, and a member that is damaged is refused.
- **No secret of a configuration is part of a digest.** A secret member counts as present or absent, and a name in a key is masked as a report masks it.
- **A finding is reopened for a new way or a higher risk.** Where the record and the finding have ways, the ways are compared and the fingerprint is not. Ways that are gone keep the status, and one that comes back is new. Where a side has no ways, a changed fingerprint reopens. Beside what changes on the tenant, a finding is also reopened when its acknowledgement has expired, when its record says `mitigated` and the finding is still reported, and when it returns after its record was resolved or superseded.
- **A change of what was read keeps the acceptance and is shown.** The keys that differ stay listed as changed until the finding is accepted again.
- **A record that no finding is about says why.** It is superseded when another bundled journey check now reports the journey, withdrawn when everything that was read is as it was, and resolved otherwise. It is judged once. Pruning removes resolved and superseded records and keeps withdrawn ones.
- **What cannot be told is not judged.** A record whose digests cannot be made now is neither rewritten, nor called gone, nor replaced by another finding. The records of the journey checks are judged gone only when all of them that apply ran.
- **An earlier baseline is taken as it is.** The first comparison adds what is there then, accepted with the record, and lists the accepted journey findings that have more than one way.

## Consequences

- An edit that changes what a step lets through and adds no way, a script for example, does not reopen: the reviewer reads what is marked changed.
- A step that is replaced by a new one makes new wires, so it reopens although it may look the same.
- How a wire is made is part of every stored baseline. A change to it reopens every accepted journey finding, so it is a change of its own, with a note in the migration guide.
- A scan reads every node of a journey, the scripts and the custom node types to make the digests.
- A caller that compares without the digests of a run gets no comparison of ways and no verdict on the records that hold digests.

## Alternatives considered

- Reopen on any change of the fingerprint: a rename reopens and a second way goes unseen.
- Reopen on any change of what was read: every edit of a script or a node reopens, and people accept without reading.
- Keep the paths themselves in the baseline: the file holds tenant text and grows with the journeys.
- Let a person mark a finding as wrong by hand: the next finding of the same cause is wrong again, and nothing says that a newer version stopped reporting it.
