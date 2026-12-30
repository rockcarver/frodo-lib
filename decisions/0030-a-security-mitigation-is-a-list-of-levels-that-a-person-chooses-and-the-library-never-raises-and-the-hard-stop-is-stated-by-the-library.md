---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
seal: sha256-g1:2d40e50426a8d990ed67108dd8b92a4b0a455b6a23fa114b4cb55e5733e71cf7
---

# A security mitigation is a list of levels that a person chooses and the library never raises, and the hard stop is stated by the library

## Context and problem statement

A flaw can often be contained in more than one way, and the ways differ in what they break: one stops the flaw from being reached in one place, another stops every use of it, and the people who rely on the configuration feel the difference. A check that holds one mitigation gives the person no choice. A library that picks the strongest mitigation that works makes a change that nobody asked for. [The writer record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0025-a-security-mitigation-is-written-only-by-an-allow-listed-writer-that-journals-before-the-write-and-reads-back-after-it.md) says how a write is made and proven; it does not say which write is made.

## Decision

- **A mitigation is a list of one to five levels.** Each entry has its own level, strictly rising, and its own write. Two levels never make the same write. A finding lists a plan for every level of its check that applies to its data, and always at least one.
- **The default is level 1, always.** A call that names no level asks for level 1 and never for another. A finding that has no plan at the level that was asked for is refused, with the levels that it has and none of their values. A level is chosen by a person and is never lowered, raised or replaced by another.
- **The hard stop is chosen by its word.** The one entry that blocks every further use of the flaw is marked as the hard stop. There is at most one, it is never an automatic mitigation, and it need not be the highest level. A call asks for it with the word `hard-stop` and never by a number: a number that names it is refused, with a fixed sentence that says to use the word.
- **The library states the hard stop.** The plan of every hard stop carries one sentence of the library, among its confirmations: it blocks further use of the flaw from now on, ends no session that exists, revokes no privilege that was already granted and undoes nothing that already happened. A check file can neither leave it out nor reword it, and the digest that an approval is bound to covers it.
- **A level says only what it prevents.** No level claims to end a session or to take back a privilege, and the text of a level states no behaviour of the platform that has not been shown on a real deployment: what is not shown is written as not confirmed.
- **An approval is for one level.** The digest of a plan covers its level, so an approval of one level never applies another.
- **A condition that is not a confirmation refuses the write.** The library does not check whether such a condition holds, for example who still refers to a journey: a mitigation that states one is not written by the library, and a person makes the change. The digest covers the confirmations of a plan, not these conditions.
- **A level is never applied by a machine on its own.** The methods that plan, apply and revert a mitigation stay off the MCP tool surface.

## Consequences

- The levels of a check are alternatives chosen when the plan is made, not a ladder: applying one usually makes the finding go away. To change level, a person reverts the first and applies the other.
- A check file lists its levels in the order of their strength for the person, and each level carries what it breaks. The bundled checks gain levels one at a time, each with the live evidence for the claims it makes.
- A caller that read the single plan of a finding reads a list, and a plan of a write names the level it is for.
- A check file whose mitigation is a single object, as every check file was before levels, is refused with one sentence, "mitigation must be a list", and nothing else is said of that check: the check is not loaded, and a validation of a catalogue reports it. The bundled check files are lists.
- The words of this record do not change the writer record: it stays as it is, and a deployment rule is a record of its own.

## Alternatives considered

- Apply the strongest level that works: a change that nobody asked for, made for the person.
- Name the last level by its number: a number moves when a level is added, the word does not.
- Let a check file word the hard stop: a file that leaves out what the hard stop does not undo makes the person believe it did.
