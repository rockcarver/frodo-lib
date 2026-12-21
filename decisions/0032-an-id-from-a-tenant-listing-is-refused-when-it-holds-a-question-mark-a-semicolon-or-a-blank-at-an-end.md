---
status: proposed
date: 2026-12-21
decision-makers:
  - maintainers
applies-to:
  - src/utils/RequestPathUtils.ts
  - src/api/InternalRoleApi.ts
  - src/api/ScriptApi.ts
  - src/api/ServiceApi.ts
  - src/ops/NodeOps.ts
  - src/ops/MappingOps.ts
issues:
  - rockcarver/frodo-lib#1273
  - rockcarver/frodo-lib#1234
  - rockcarver/frodo-lib#1192
---

# An id from a tenant listing is refused when it holds a question mark, a semicolon or a blank at an end

## Context and problem statement

Some functions look an object up and delete it by the id that the tenant lists for it (a script, a custom node or a new-style mapping by name, or every one of them), and the internal role and service functions take an id from a list as well. The caller never sees that id, so no caller can check it. The request path guard of https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md (a request path that leaves its route is refused in one place) leaves a `?`, a `;` after a name, a blank at the start and a slash on a route that has no row alone, and its bullet "Open, on purpose" tells the caller that hands an id to refuse a `?` and a `;` itself. For an id that the tenant listed there is no such caller. The first `?` starts the query, so the id `a?b` addresses `a`, and a server may cut the path parameters off at a `;`.

## Decision

- **A plain id is the id of these functions.** It is one segment of a request path by the rule of `isRequestSegment` (`src/utils/RequestPathUtils.ts`: not empty, not `.` or `..`, no slash, backslash, `?`, `#`, `%` or control character, no lone surrogate, no blank at either end) that holds no `;` anywhere. `assertPlainId` refuses anything else before a request is made, with a message that says what an id has to be and never holds the id. The length of an id is not part of the rule.
- **Where it is checked:** the delete of a script (`ScriptApi.deleteScript`, which every delete of a script ends in), the delete of a custom node (`NodeOps.deleteCustomNode`, on the id as it was given or listed, before the version suffix is added), the delete of a new-style mapping (`MappingOps.deleteMapping`, the name after `mapping/`), the internal role functions that take an id (`InternalRoleApi`, which also refuse a `;`), and the service functions that take the id of a service and read or delete it (`ServiceApi`). The id of a service that holds a slash, `federation/<name>`, is checked as the name after the prefix. The type and the id of a next descendent stay encoded into one segment each.
- **A function that works through a list** reads the id of an entry once, as an own data property (`listedIdOf`), and checks what it sends. An entry whose id is not usable (not text, inherited, a getter, unreadable) is refused like an odd id.
- **A refused id is one failed item.** The function treats it as it treats a delete that fails with HTTP 500: the others are tried or not exactly as they are for that failure, and the refusal itself never holds the id.
- **This record replaces the bullet "Open, on purpose" of the request path guard record for these functions only** (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md, a request path that leaves its route is refused in one place). For every other function the bullet stands, and the guard stays the one place that refuses a path that leaves its route. The record does not list that record in `supersedes`, because that would retire the whole of it.

## Consequences

- A plain id sends the request that it always sent. An id that held a `;`, a `?` or a blank at the start is not sent, and a service id with a slash that is not `federation/<name>` is not sent.
- Not covered, by design: the ids that a push reads from a file (their rule keeps a `;` after a name), the functions that write a service (their ids come from a file or a caller), and the other deletes by name (realm, resource type, theme, application, IGA). Each takes the same check in a change of its own.
- Not known: nobody has tried a `;` or a `?` against a tenant. The harm rests on how a server reads a path, which is not verified, so the record refuses an id that no tenant is known to list and protects against a behaviour that was not observed.
- The record is proposed. While it is, the decision is reversible: the checks are the whole change.

## Alternatives considered

- Refuse a `;` in `isRequestSegment`: it changes every id of the file-set pushes, which have tests of their own that take a `;` after a name.
- Leave the guard as the only check, as the request path guard record says: the guard cannot tell `a?b` from an id that holds a query on purpose.
