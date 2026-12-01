---
status: proposed
date: 2026-12-01
decision-makers:
  - maintainers
applies-to:
  - src/api/**
  - src/ops/**
  - src/mcp/CapabilityMetadata.ts
issues:
  - rockcarver/frodo-lib#1114
  - rockcarver/frodo-cli#1365
---

# A platform-defined object that regular functions must not touch has its own system modules and a hard-coded list

## Context and problem statement

Some objects are defined by the platform, not by the people who administer a tenant: the managed objects `svcacct` and `teammember`, and the internal roles that IDM creates when it first starts. A function that treats them like any other object can delete what the platform needs or overwrite what it keeps. When this was decided, on 2026-12-01, the managed objects were kept apart from the others by guards of which only three had a test, and the internal roles were not kept apart at all: the regular role functions read, wrote and deleted every role. The rule must hold for every family that comes next. It builds on the layers of https://github.com/rockcarver/frodo-lib/blob/main/decisions/0004-layers-and-dependency-direction.md (api layer and ops layer), the module shape of https://github.com/rockcarver/frodo-lib/blob/main/decisions/0005-module-placement-and-anatomy.md (one api module and one ops module) and the facade rule of https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0007-public-api-only-through-the-frodo-facade.md (the public API only through the facade).

## Decision

- **Definition.** A system object is an object that the platform defines itself and that regular functions must not read as a regular object, list, write or delete. It is identified by a hard-coded list in the system api module of its family (`MANAGED_SYSTEM_OBJECT_TYPES`, `INTERNAL_SYSTEM_ROLE_IDS`), never by what it grants or holds, and never by an option. Ids are compared without regard to case.
- **Two modules for a family.** The regular api and ops modules (`ManagedObject*`, `InternalRole*`) serve everything else. The system modules (`ManagedSystemObject*`, `InternalSystemRole*`) serve the system objects only. The regular api imports the list from the system api, never the reverse.
- **Every function guards.** Every function of the regular api module refuses a system object by its id or type with a plain `Error` that points at the system module, or leaves it out of a list it reads, in memory. Every function of the system api module refuses what is not a member with a `FrodoError` that names the members. The guards are in the api layer; an ops function may add a check that stops a lookup by name before any request.
- **One request.** The regular list and the system list send the same request, and each filters the answer in memory, so that a recorded flow keeps its requests. A filtered page keeps the paging cookie, so that a page that holds only system objects does not end the read.
- **The system module acts only when asked.** What the system module deletes or writes is its own explicit decision; the regular module never does, whatever a list or a file holds.
- **Facade and MCP.** The system modules have their own facade namespace (`frodo.idm.managedSystem`, `frodo.roleSystem`). Every capability there that changes or deletes is `critical` in `src/mcp/CapabilityMetadata.ts`, which only the `admin` policy preset reaches.
- **Every path is checked.** Configuration functions, imports, exports, file sets and the MCP reach objects around the api modules; each is closed, or a test shows that it is covered.
- **Tests.** A guard table has a row for every function of both api modules and a check that compares the functions that a module exports with its rows, so a function without a row fails. A test pins each list.

## Consequences

- A change that adds a function to one of these modules adds its guard and its row in the same pull request. A new family follows this checklist: name the list and its source; create `<Domain>SystemObjectApi` with the list and a guard in each function; guard every function of the regular api; search every other path (config, generic REST, import, export, file sets, MCP); create and register the system ops module; add the MCP entries; add the guard table with its coverage check; list the heritage output that changes and the recordings that must still replay; write the migration entry and a record that cites this one.
- The list is a snapshot of what the platform defines: an object that it adds later is not protected until it is listed. The test of the list and the recorded answers it is compared with are the check.
- A system object that a tenant has changed (a built-in role that was given privileges) is still a system object: regular exports and pulls leave it out, and no regular function updates it.
- The word "system" also names `frodo.idm.system`, the namespace of the IDM connectors and their objects; the two are unrelated.

## Alternatives considered

- A flag on the object, or a rule on what it grants: the platform sets no flag, and a built-in role may be given privileges, so such a rule protects too little or too much.
- Asking the platform for the list at run time: it costs a request, and a test cannot pin an answer that no recording holds.
