---
status: proposed
date: 2026-12-29
decision-makers:
  - maintainers
applies-to:
  - src/ops/cloud/EnvFeatureOps.ts
  - src/ops/cloud/FeatureOps.ts
---

# The functions of the environment features and of the combined feature list are stable

## Context and problem statement

`readEnvFeatures`, `readEnvFeature`, `installEnvFeature` and `uninstallEnvFeature` of `frodo.cloud.env`, and `readFeatures`, `readFeature`, `installFeature` and `uninstallFeature` of `frodo.cloud.feature`, carried the tag `@experimental`, which [core 0019](core/0019-experimental-features-are-not-bound-by-compatibility-records.md) makes the mark of an experimental library function and whose removal it makes a decision. A check against a live Advanced Identity Cloud environment on 2026-12-29 confirmed them.

## Decision

- The eight functions are not experimental: their documentation carries no `@experimental` tag.
- They are bound like any other public function from the first release after 5.0.0-107.
- A change that breaks a caller of one of them (its name, its arguments or a member of its result) is a breaking change and goes into MIGRATION.md.

## Consequences

- The shape of the results can no longer change freely between releases.
- The `feature` commands of frodo-cli carry no experimental label, so the library and the command line promise the same.
