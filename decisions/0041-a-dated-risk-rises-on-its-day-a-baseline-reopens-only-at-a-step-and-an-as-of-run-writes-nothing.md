---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1494
seal: sha256-g1:7dd962ec6804b18d1f1ca51ebd8f05ea7ce458ed9d3f2f2dd9909552410cf324
---

# A dated risk rises on its day, a baseline reopens only at a step, and an as-of run writes nothing

## Context and problem statement

A requirement with a date makes a finding matter more when the date passes, without any change of the tenant. A baseline that reopened every day, or a pipeline that could freeze the clock, would make such dates useless.

## Decision

- **The date is applied when the catalogue is loaded,** on the evaluation day (today, UTC, or the as-of day). The evaluator has no clock, and scan, find, describe and the baseline see one risk.
- **A dated risk rises on the day of its step.** The baseline rule that a higher risk reopens a finding does the rest: a finding reopens once at each step and stays reopened until the baseline is updated. It says the day in `dated`.
- **A source that judges a date puts a bucket in its evidence, never a number of days,** and judges it at the time of the run, or the start of the as-of day, so that a finding changes when the bucket does.
- **A record holds `next`, the day and risk of the next rise.** Apart from the days on which a record was first and last seen and `generatedAt`, a baseline changes only at a step or with the tenant, the profile, the policy, the layers or the library. Fingerprints hold configuration values and such buckets, never a day of the run.
- **An acceptance ends when a step raises its risk.** A record whose step has passed is not accepted until it is compared again.
- **An as-of run previews a day that is today or later and writes nothing:** its report says `preview`, has no next baseline, and reads risks, acceptance expiry and exit code at that day. A past day is refused.
- **The command line and MCP set no clock:** the `now` option of the library, which says what today is, is for tests and replays. MCP takes no day and reports today.

## Consequences

- A pipeline fails on the day that a step puts a finding at or above its threshold, and not before; an as-of run can warn ahead of it.
- A record of a check that the profile leaves out is kept, not resolved.

## Alternatives considered

- Change the fingerprint with the date: every day would be a new fingerprint.
- Keep the dates in the baseline: a changed profile would not move them.
- Allow past days: a pipeline could keep yesterday's risk forever.
