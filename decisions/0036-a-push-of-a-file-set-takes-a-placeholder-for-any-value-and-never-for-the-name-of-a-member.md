---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/internal/FileSetEngine.ts
  - src/utils/ExportFileFormatUtils.ts
  - src/ops/IdmConfigOps.ts
  - src/ops/ManagedObjectSchemaOps.ts
  - src/ops/ServiceOps.ts
  - src/ops/internal/ObjectFolderEngine.ts
issues:
  - rockcarver/frodo-cli#1365
  - rockcarver/frodo-lib#1439
  - rockcarver/frodo-lib#1440
seal: sha256-g1:a7cb80081198164b0fe3fa944539b45f4a15fc374929a0fd2c4082779423e2d1
---

# A push of a file set takes a placeholder for any value and never for the name of a member

## Context and problem statement

The commands filled the placeholders of a file as text before they read it, so a placeholder could stand anywhere, and a value could add, replace or name a member of the file, the id included. The types that moved into the library each read their files in their own way, and most refused a placeholder that stood without quotes or made an id.

## Decision

- Every JSON file of a file set is filled and read by one function of the engine, with one set of rules for every type.
- A placeholder inside a string takes its value as the content of that string. A placeholder without quotes stands for a whole value: its value is one JSON value, where a value stands.
- No member name holds a placeholder, however the name is written. An escaped `\${` is text.
- Once filled, no object writes a member name twice, also in a file without a placeholder.
- A placeholder can make any value, an id included. The filled id is checked by the rule that checks a written one, two files that fill to one id are not both written, and no file is read or written by a name that is made of a filled value.
- A reference to a file is never made by a placeholder.
- What was read is not filled again. A script or text file that a push of an Identity Management configuration object reads is filled once, only for the names that the state holds: any other `${...}`, and one behind an odd number of backslashes, stays.
- A file that breaks a rule is the error of its own outcome, nothing is sent for it, and the message names the file and never a name or a value.

## Consequences

- A push refuses files that the commands took: a value without quotes that is not one JSON value, a placeholder in a member name and a member written twice. These are differences outside the three of [the record on file sets through the type's own read and write](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md), and this record is the one that it asks for. They are listed in `MIGRATION.md`.
- A value that fills an id is part of the path of a request, and for the types with a list of objects also of the id of the outcome.
- The import of an Identity Management configuration object takes what a push read as it is, and a push that merges a managed object writes back what the tenant holds as it read it. The import that a caller hands an object to still fills it.
- A new type gets the rules by reading with the engine, and adds a row to the test of the ids.

## Alternatives considered

- An option for each type: a new type could leave the rules out without anyone deciding it.
- Ids that a placeholder never makes: the commands filled them, and a tree that names its objects by a value of the environment could not be pushed.
