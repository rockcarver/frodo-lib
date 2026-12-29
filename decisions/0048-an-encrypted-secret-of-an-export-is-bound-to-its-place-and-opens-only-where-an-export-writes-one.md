---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/utils/secrets/**
  - src/lib/ExportsAtFacade.ts
seal: sha256-g1:b9b5de4a5b88e8daa1658c487c7da60659a698b72ee75bf120a3502148645685
---

# An encrypted secret of an export is bound to its place and opens only where an export writes one

## Context and problem statement

[core 0033](core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md) has a classic export encrypt secrets and an import open them. An export is a file that people edit, split into many files and import into other realms and environments. On 2026-12-27, before the first stable release with encrypted exports, we had to decide what an encrypted entry belongs to.

## Decision

- **An entry is bound to its place:** the kind of object (its section of the export), the id that the object stands under, and the path to the value. The object and every object on the way say which they are by the members that a write addresses them by (ids, name, type and the like); a write that takes its target from another member adds it. An entry of a list is named by what tells it apart where no other has that, not by its index.
- **Not to the realm, the host or the rest of the file.** An export imports into other realms and environments, and a file for each object holds the same places. An object that exports hold in more than one form, such as a mapping, a connector, a managed object definition or a node, has one place in all of them. A definition on its own has a kind of its own.
- **An `import*` function says how its data is read, never the data.** A write of a raw configuration object opens nothing, and a write of a part of a configuration entity opens only a managed object definition. A new function that takes other data than an export document says how it is read. A caller that writes with another function opens the data with `frodo.utils.secrets.decryptSecrets`, which reads it by its shape.
- **An import opens an entry only where an export writes one:** at its place, and at a member that the export rule encrypts. An entry that stands elsewhere, or was changed, refuses the whole data before anything is written. A missing or other key, or a version that is not opened, keeps the tenant's values, as core 0033 says.
- **What is authenticated has a version.** A change to it takes a new version of the entry.
- **One import derives keys for a bounded number of salts.**
- **Address fields, such as hosts and URLs, are not bound to the secret.** Someone who can edit an export can change where a secret is used, so changes to hosts and URLs need review, and the documentation of encrypted exports says so.

## Consequences

- An edit that copies or moves an entry, or changes what says which an object on the way is, no longer opens: the secret itself goes in its place.
- A program that splits or merges export data keeps the names of sections and the ids of objects. One that moves a part of an object into another object opens it first.
- An export function that hands objects to a callback says their section, or their secrets open only in the shape in which they were written.
- Entries of version 1, which only prereleases wrote, are not opened.

## Alternatives considered

- Bind only the name of the member: it does not say which object a value belongs to.
- Bind the realm or the host: an export could not be imported into another environment.
- Bind the address fields too: an export could not be pointed at the systems of another environment without its secrets being typed again.
