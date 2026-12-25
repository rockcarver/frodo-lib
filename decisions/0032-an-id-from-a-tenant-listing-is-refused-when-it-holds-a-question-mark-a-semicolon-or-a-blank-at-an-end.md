---
status: proposed
date: 2026-12-21
decision-makers:
  - maintainers
applies-to:
  - src/utils/RequestPathUtils.ts
  - src/api/**
  - src/ops/NodeOps.ts
  - src/ops/MappingOps.ts
  - src/ops/ScriptOps.ts
  - src/ops/InternalRoleOps.ts
  - src/ops/ServiceOps.ts
  - src/ops/IdmConfigOps.ts
  - src/ops/EmailTemplateOps.ts
  - src/ops/JourneyOps.ts
issues:
  - rockcarver/frodo-lib#1273
  - rockcarver/frodo-lib#1234
  - rockcarver/frodo-lib#1192
---

# An id from a tenant listing is refused when it holds a question mark, a semicolon or a blank at an end

## Context and problem statement

Some functions look an object up and delete it by the id that the tenant lists for it (a script, a custom node or a new-style mapping by name, or every one of them), and the internal role and service functions take an id from a list as well. The caller never sees that id, so no caller can check it, and a caller that types an id is held to the same rule, because the check sits where the path is built. The request path guard of https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md (a request path that leaves its route is refused in one place) leaves a `?`, a `;` after a name, a blank at the start and a slash on a route that has no row alone, and its bullet "Open, on purpose" tells the caller that hands an id to refuse a `?` and a `;` itself. For an id that the tenant listed there is no such caller. The first `?` starts the query, so the id `a?b` addresses `a`, and a server may cut the path parameters off at a `;`.

## Decision

- **A plain id is the id of these functions.** It is one segment of a request path by the rule of `isRequestSegment` (`src/utils/RequestPathUtils.ts`: not empty, not `.` or `..`, no slash, backslash, `?`, `#`, `%` or control character, no lone surrogate, no blank at either end) that holds no `;` anywhere. `assertPlainId` refuses anything else before a request is made, with a message that says what an id has to be and never holds the id. The length of an id is not part of the rule.
- **Where it is checked, for a listed id and for an id that a caller types alike:** the delete of a script (`ScriptApi.deleteScript`, which every delete of a script ends in, so `deleteScript(id)` refuses a typed id too), the delete of a custom node (`NodeOps.deleteCustomNode`, on the id as it was given, so `deleteCustomNode(id)` too, or as it was listed, before the version suffix is added), the delete of a new-style mapping (`MappingOps.deleteMapping`, the name after `mapping/`, also when a caller types it), the internal role functions that take an id (`InternalRoleApi`, which also refuse a `;`), and the service functions that take the id of a service and read or delete it (`ServiceApi`). The id of a service that holds a slash, `federation/<name>`, is checked as the name after the prefix. The type and the id of a next descendent stay encoded into one segment each.
- **Some bulk deletes apply a narrower rule to the ids that the tenant lists.** `deleteConfigEntities`, `deleteConfigEntitiesByType`, `deleteEmailTemplates`, `deleteJourneys` and `removeOrphanedNodes` (the id and the node type) refuse a listed id that holds a `?` or a `;`, is not text, or is empty or blank (`assertAddressableListedId`, `src/utils/RequestPathUtils.ts`): an id of a config entity can be two names joined by a `/`, which the rule of a plain id does not take. An id that a caller types for one of their single deletes is checked where its path is written (below). A next descendent of a service whose id or type is not text, is empty or is blank is refused where its path is built (`ServiceApi`).
- **A function that works through a list** reads the id of an entry once, as an own data property (`listedIdOf`), and checks what it sends: the lists of scripts, custom nodes, internal roles and the service delete and read loops do. An entry whose id is not usable (not text, inherited, a getter, unreadable) is refused like an odd id. Two do not: `deleteMappings` derives the id from the name (`mapping/` and the name) and never reads the `_id` that the list holds, and the pull of services reads the `_id` of a listed service plainly (the service then goes through the checked `getService`).
- **A delete by id addresses that id or sends nothing.** Every delete by id that does not apply the rule of a plain id, typed or listed, writes the id with `encodeTargetName` (`src/utils/RequestPathUtils.ts`): a `?`, a `;` or a lone surrogate is refused, a `%` is written `%25` and a `/` `%2F`, which the unchanged guard refuses on a route that takes none. A write by id that a delete makes goes the same way, and a function that decides from a read what to change refuses such an id before it reads. Other reads write `%` and `/` alike (`encodePathName`) and are not refused. The id of a config entity is a path of names (`schedule/<name>`) and keeps its slashes (`encodeTargetPath`). Every other id is sent as it is.
- **A refused id is one failed item.** The function treats it as it treats a delete that fails with HTTP 500: the others are tried or not exactly as they are for that failure, and the refusal itself never holds the id.
- **This record replaces the bullet "Open, on purpose" of the request path guard record for these functions, and what it says of a `/` for every delete by id, only** (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md, a request path that leaves its route is refused in one place). For every other function the bullet stands, and the guard stays the one place that refuses a path that leaves its route. The record does not list that record in `supersedes`, because that would retire the whole of it.

## Consequences

- A plain id sends the request that it always sent. An id that held a `;` or a `?` is not sent by a delete. A service id with a slash that is not `federation/<name>` is not sent.
- A delete by id with a `%` now sends `%25`, so a caller passes an id as it is, not encoded.
- A push of internal roles from a file set creates and updates the roles through the role functions, so a role file whose `_id` holds a `;` is now refused (an error for that file, no request, the other files go on). The pull of roles still writes a file for such a role, so pull and push of that role no longer round-trip. This is accepted here and left for the file-set rules.
- The pull of services reads each listed service through the checked `getService`, so a listed service id that is not a plain id (`a;b`, `a?x`, ` a`) now gives an `unreadable` finding and no file. It wrote `a;b.json` for `a;b`, and for `a?x` a file `a.json` that held the service `a`, the wrong object under a wrong name.
- The reads and the updates of the same objects by a typed id (`readScript`, `updateScript`, `readCustomNode`, `readMapping`) are not checked and send the id as given: only the deletes and the functions named above are.
- Not covered, and a known gap: the write paths of a service (`putService`, `putServiceNextDescendent`, a push from a file) do not check the id. So `importService` with `clean` on is refused for an id that is not a plain id (the delete that comes first refuses it and nothing is sent), and with `clean` off sends `PUT` for it as the file holds it (`a;b`, `a?x`, ` a` and `a/b` are all sent).
- A blank at an end of an id is refused for a plain id only; elsewhere the guard refuses it where it ends the URL.
- Not known: nobody has tried a `;`, a `?` or a `%25` against a tenant. The harm rests on how a server reads a path, which is not verified, so the record refuses an id that no tenant is known to list and protects against a behaviour that was not observed.
- The record is proposed. While it is, the decision is reversible: the checks are the whole change.

## Alternatives considered

- Refuse a `;` in `isRequestSegment`: it changes every id of the file-set pushes, which have tests of their own that take a `;` after a name.
- Leave the guard as the only check, as the request path guard record says: the guard cannot tell `a?b` from an id that holds a query on purpose.
