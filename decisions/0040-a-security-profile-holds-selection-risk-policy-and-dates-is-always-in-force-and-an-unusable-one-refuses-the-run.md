---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
  - src/mcp/**
issues:
  - rockcarver/frodo-lib#1494
seal: sha256-g1:f0ded85fae318b152ee86165b133ffab8ba5aae54341f10a884c60cbce8919d7
---

# A security profile holds selection, risk, policy and dates, one is always in force, and an unusable one refuses the run

## Context and problem statement

What a scan finds and how much it matters differ between organisations, and post-quantum requirements carry dates. A layer can only override a risk, and its findings are marked as custom. A profile that was skipped when it could not be read would lower risk without anyone seeing it.

## Decision

- **A profile says which checks run, their fixed risk, the policy values and the dated steps of the schedules** `transport`, `signatures` and `encryption`. It holds no check. A check names a schedule, never a date.
- **One profile is always in force.** When none is named it is `nist`, whose steps follow the transition dates of NIST IR 8547. The library bundles `nist` and `pqc-strict`, which is nowhere less strict than `nist`.
- **A profile of a customer has an id with a dot, extends one bundled profile (`nist` when it names none) and changes it.** It is checked strictly: an unknown member, schedule, check or family, another schema, days or risks that do not rise, a policy that cannot be used or a newer library refuses the run, and `validate` names the problems (at most ten of a profile's). It is never skipped.
- **The risk of a check is its own risk, raised by the step of its schedule, then the fixed risk of the profile, then the override of a layer.** A step never lowers. A fixed risk or an override ends the dates of its check, and the report says so.
- **No check is dropped or rated lower silently:** every check that the profile does not run, and every check whose risk it puts below that of `nist` on the evaluation day or later, is listed in the report.
- **A caller that cannot be trusted to weaken nothing does not choose a profile:** MCP always uses `nist` (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0034-a-security-capability-on-mcp-takes-a-fixed-list-of-inputs-returns-a-bounded-view-and-writes-nothing.md, a fixed list of inputs).

## Consequences

- A changed profile is a changed hash in the baseline, so a comparison can say that the profile changed.
- A new schedule name is a new feature of the library, so a check that uses it asks for that version.

## Alternatives considered

- Profiles as bundled layers: their findings would be custom, and a layer cannot select checks or hold dates.
- Skip a profile that cannot be read: a silently lower risk.
