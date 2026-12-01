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

Some objects are defined by the platform, not by the people who administer a tenant: the managed objects `svcacct` and `teammember`, and the internal roles that IDM creates when it first starts. A function that treats them like any other object can delete what the platform needs or overwrite what it keeps. When this was decided, on 2026-12-01, the managed objects were kept apart from the others by guards that a test file had only just pinned (before it, three of them had a test), and the internal roles were not kept apart at all: the regular role functions read, wrote and deleted every role. The rule must hold for every family that comes next. It builds on the layers of https://github.com/rockcarver/frodo-lib/blob/main/decisions/0004-layers-and-dependency-direction.md (api layer and ops layer), the module shape of https://github.com/rockcarver/frodo-lib/blob/main/decisions/0005-module-placement-and-anatomy.md (one api module and one ops module) and the facade rule of https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0007-public-api-only-through-the-frodo-facade.md (the public API only through the facade).

## Decision

- **Definition.** A system object is an object that the platform defines itself and that regular functions must not read as a regular object, list, write or delete. It is identified by a hard-coded list in the system api module of its family (`MANAGED_SYSTEM_OBJECT_TYPES`, `INTERNAL_SYSTEM_ROLE_IDS`), never by what it grants or holds, and never by an option.
- **Two modules for a family.** The regular api and ops modules (`ManagedObject*`, `InternalRole*`) serve everything else. The system modules (`ManagedSystemObject*`, `InternalSystemRole*`) serve the system objects only. The regular api imports the list from the system api, and the system api imports no list or function from the regular api (it may import a type).
- **Every function guards.** Every function of the regular api module refuses a system object by its id or type with a plain `Error` that points at the system module, or leaves it out of a list it reads, in memory. A function of the system api module that takes a key refuses what is not a member with a `FrodoError` that names the members, and a function of it that lists keeps only the members, in memory. The guards are in the api layer; an ops function may add a check that stops a lookup by name before any request.
- **The key is checked as it is addressed.** Where the object is addressed by an id that goes into a request path, the regular functions first refuse an id that is not one name (so that a name with a blank at its end, `x%2D`, `a/../x` and `x?y` do not reach the object that a server reads them as), then compare it with the list. The system functions compare the id as it is given (apart from the case, where the family has chosen it) and send the listed spelling, never a folded one.
- **A family chooses how it compares.** The managed family compares types exactly: a type is a name that the platform fixes. The internal roles compare ids in a folded form in the regular functions (the case of the letters, the compatibility forms, combining marks, format and control characters, dashes, the Hangul fillers), because the platform may match ids loosely and how it does is not verified; they refuse `OpenIDM-Admin` and `openidm-admın`, and over-protect a custom role whose id folds onto a system id, which no library function then reads or deletes. The fold is a choice and covers what it lists: not a server that normalises a path before it parses it. The system functions accept the listed ids and their case variants only. A family says which it chose, and why.
- **One request, where the collection is one.** Where the regular and the system objects live in one collection (the internal roles), the regular list and the system list send the same request and each filters the answer in memory, so that a recorded flow keeps its requests; a filtered page keeps the paging cookie, so that a page that holds only system objects does not end the read. Where each type has its own collection (the managed objects), there is no shared request.
- **The system module acts only when asked.** What the system module deletes or writes is its own explicit decision; the regular module never does, whatever a list or a file holds.
- **Facade and MCP.** The system modules have their own facade namespace (`frodo.idm.managedSystem`, `frodo.roleSystem`). Every capability there that changes or deletes is `critical` in `src/mcp/CapabilityMetadata.ts`, which only the `admin` policy preset reaches.
- **Every path is checked.** Configuration functions, imports, exports, file sets and the MCP reach objects around the api modules; each is closed, or a test shows that it is covered.
- **The rule is checked by a test.** A guard table has a row for every function of both api modules and a check that compares the functions that a module exports with its rows, so a function without a row fails. A test pins each list. The checks are `src/api/ManagedSystemObjectGuards.unit.test.ts` (managed objects and their schema) and `src/api/InternalRoleApi.unit.test.ts` with `src/api/InternalSystemRoleApi.unit.test.ts` (internal roles).

## Consequences

- Covered when this was decided (on 2026-12-01): the managed objects, with 13 guards in the regular api, 10 in the system api and 3 in the config functions of one entry of the entity `managed` (`IdmConfigOps`); the managed object schema, whose v2 read is split by module, guarded in the regular schema functions, with one read-only function on the system side and its writes withheld on purpose until confirmed on a tenant; and the internal roles. Open gap, not a rule: the config functions that read or write a whole entity `managed` have no guard of their own, and no test shows what they do with a system type that a `managed` config holds.
- A change that adds a function to one of these modules adds its guard and its row in the same pull request. A new family follows this checklist: name the list and its source; decide whether the platform matches case, and how an id is addressed; create `<Domain>SystemObjectApi` with the list and a guard in each function; guard every function of the regular api; search every other path (config, generic REST, import, export, file sets, MCP); create and register the system ops module; add the MCP entries; add the guard table with its coverage check; list the heritage output that changes and the recordings that must still replay; write the migration entry, and a record that cites this one with its row in the index of `decisions/README.md`.
- The list is a snapshot of what the platform defines: an object that it adds later is not protected until it is listed. The test of the list and the recorded answers it is compared with are the check.
- A system object that a tenant has changed (a built-in role that was given privileges) is still a system object: regular exports and pulls leave it out, and no regular function updates it.
- The word "system" also names `frodo.idm.system`, the namespace of the IDM connectors and their objects; the two are unrelated.

## Alternatives considered

- A flag on the object, or a rule on what it grants: the platform sets no flag, and a built-in role may be given privileges, so such a rule protects too little or too much.
- Asking the platform for the list at run time: it costs a request, and a test cannot pin an answer that no recording holds.
