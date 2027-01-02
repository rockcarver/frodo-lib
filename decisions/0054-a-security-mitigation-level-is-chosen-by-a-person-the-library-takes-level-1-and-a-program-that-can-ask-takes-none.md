---
status: proposed
date: 2027-01-01
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
supersedes:
  - 0030
---

# A security mitigation is a list of levels that a person chooses, a program that asks a person takes no level for them, and the library states the hard stop

## Context and problem statement

[The levels record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0030-a-security-mitigation-is-a-list-of-levels-that-a-person-chooses-and-the-library-never-raises-and-the-hard-stop-is-stated-by-the-library.md) made level 1 the default of every call. A command line followed it, so a person who named no level got level 1 without seeing the others, and was refused where a finding had no level 1. This record replaces that record: it keeps every rule of it and changes what a program that asks a person does with no level.

## Decision

- **A mitigation is a list of one to five levels.** Each entry has its own level, strictly rising, and its own write. Two levels never make the same write. A finding lists a plan for every level of its check that applies to its data, and always at least one.
- **The library takes level 1.** A call to the library that names no level asks for level 1 and never for another. A finding that has no plan at the level that was asked for is refused, with the levels that it has and none of their values. A level is never lowered, raised or replaced by another.
- **A program that asks a person takes no level for them.** When the person named none and the finding has several, it asks, with none preselected, and where it cannot ask it refuses and names how to ask for each level. A finding with one level needs no question about the level. A run over many findings changes a finding with several levels only when a level was named.
- **The hard stop is chosen by its name.** The one entry that blocks every further use of the flaw is marked as the hard stop. There is at most one, it is never an automatic mitigation, and it need not be the highest level. It is asked for with `hard-stop`, never by a number: a number that names it is refused, with a fixed sentence that says to use the word. A program names the level `hard-stop` wherever it names a level, and says that it is a hard stop. It is never taken without a question or its name.
- **The library states the hard stop.** The plan of every hard stop carries one sentence of the library, among its confirmations: it blocks further use of the flaw from now on, ends no session that exists, revokes no privilege that was already granted and undoes nothing that already happened. A check file can neither leave it out nor reword it, and the digest that an approval is bound to covers it.
- **A level says only what it prevents.** No level claims to end a session or to take back a privilege, and the text of a level states no behaviour of the platform that has not been shown on a real deployment: what is not shown is written as not confirmed.
- **An approval is for one level.** The digest of a plan covers its level, so an approval of one level never applies another.
- **A condition that is not a confirmation refuses the write.** The library does not check whether such a condition holds, for example who still refers to a journey: a mitigation that states one is not written by the library, and a person makes the change. The digest covers the confirmations of a plan, not these conditions.
- **A level is never applied by a machine on its own.** The methods that plan, apply and revert a mitigation stay off the MCP tool surface.

## Consequences

- The levels of a check are alternatives chosen when the plan is made, not a ladder: applying one usually makes the finding go away. To change level, a person reverts the first and applies the other.
- A check file lists its levels in the order of their strength for the person, and each level carries what it breaks. The bundled checks gain levels one at a time, each with the live evidence for the claims it makes.
- A caller that read the single plan of a finding reads a list, and a plan of a write names the level it is for.
- A check file whose mitigation is a single object is refused with one sentence, "mitigation must be a list", and nothing else is said of that check: the check is not loaded, and a validation of a catalogue reports it. The bundled check files are lists.
- A script that named no level for a finding with several names one now.
- The words of this record do not change the writer record: a deployment rule is a record of its own.

## Alternatives considered

- Keep level 1 as the default of a command line: a change that the person did not choose.
- Preselect a level in the question: Enter would choose it.
- Apply the strongest level that works: a change that nobody asked for, made for the person.
- Number the hard stop only: a number moves when a level is added, the word does not.
- Let a check file word the hard stop: a file that leaves out what the hard stop does not undo makes the person believe it did.
