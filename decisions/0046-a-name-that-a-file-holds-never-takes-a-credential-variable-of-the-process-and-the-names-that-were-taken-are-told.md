---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/utils/CredentialVariables.ts
  - src/utils/secrets/SecretNames.ts
  - src/utils/ExportImportUtils.ts
  - src/ops/cloud/SecretsOps.ts
  - src/shared/State.ts
seal: sha256-g1:33169e4bffb647a4edec18b5e00909df55af305cfc43de270ac1173e9b353b5e
---

# A name that a file holds never takes a credential variable of the process, and the names that were taken are told

## Context and problem statement

A push fills the placeholders of its files from the environment of the process when the caller turns that on, because pipelines hand their values over as variables. A pipeline also holds credentials in that environment that have nothing to do with the tenant: those of the CI system, of cloud providers and of package registries. Which variables a run used was not visible.

## Decision

- **Credential variables are never read for a name that a file holds.** This holds for a placeholder and for the variable that the value of a secret is looked up in: Frodo's own, and those of CI systems, cloud providers and package registries.
- **The names are whole names, listed in one place,** the module of secret names, and are matched whatever their case. A name is added when a platform or its own tools define it, so that a name that a pipeline or a configuration chooses keeps working. No prefix or ending is matched.
- **Only the exact name of a variable is read.** A name is judged and then read as one and the same: nothing is read unless the process has a variable of exactly that name (on Windows the case aside).
- **What the caller gives is used.** A value that is put into the state under such a name, from a file or an option that the caller chose, fills like any other.
- **The names that were taken are told.** The library notes on the state the name of every variable of the process that it took for a name that a file holds, and never the value, so that a caller shows them.

## Consequences

- A file that names a listed variable fails to push and the message says why. The caller gives the value by name or renames the placeholder. This is a breaking change and is in `MIGRATION.md`.
- A credential under a name that is not on the list is still read: the list narrows what a file can name, and the told names show what was used.
- A new way of taking a value from the process goes through the one read function and notes the name.

## Alternatives considered

- Reading only the names that a pull writes, or names from an allow list: it breaks every pipeline that names its own variables.
- Matching prefixes such as `AWS_`: it refuses names that pipelines choose for values of the tenant.
- Keeping only Frodo's own names and documenting the rest: the common platform names are known and cheap to refuse.
