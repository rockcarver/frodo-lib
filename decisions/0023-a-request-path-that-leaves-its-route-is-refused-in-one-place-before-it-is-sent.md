---
status: accepted
date: 2026-12-16
decision-makers:
  - maintainers
applies-to:
  - src/api/BaseApi.ts
  - src/api/RequestPathRefusal.ts
  - src/utils/RequestPathGuard.ts
  - src/ops/internal/RequestPathPrecondition.ts
issues:
  - rockcarver/frodo-lib#1114
  - rockcarver/frodo-cli#1264
seal: sha256-g1:25c7c852060ca2584028b89d4587ff4c725aa5c363b6c677528e2d60547af5cc
---

# A request path that leaves its route is refused in one place, before the request is sent

## Context and problem statement

A function builds the URL of a request from a template and values that a caller or a tenant gave (an id, a name, a type). A request layer resolves `..`, cuts a query and a fragment off and reads a backslash as a slash, and a server may decode an escape, cut the path parameters off a segment or trim a blank, so a value that was meant as one name can address another object: `../managed/svcacct/x` as the id of a reconciliation run is a managed system object. A check in each function (an id that is one name, tested in the api or the ops layer) covers the functions that have it and nothing that is added later, and it cannot tell a legal id that holds a slash (`ui/themerealm`, `audit/activity/watchedFields/wildcard`) from a hostile one. It builds on https://github.com/rockcarver/frodo-lib/blob/main/decisions/0004-layers-and-dependency-direction.md (the api layer builds the request) and on https://github.com/rockcarver/frodo-lib/blob/main/decisions/0022-a-platform-defined-object-has-its-own-system-modules-and-a-hard-coded-list.md (which names the objects that a list protects).

## Decision

- **One place.** The request layer reads the path of the URL of every request before it sends it, and refuses a path that leaves its route (`src/utils/RequestPathGuard.ts`, registered by `src/api/BaseApi.ts`). No function checks a path for that purpose on its own, and a new function needs no check of its own.
- **First.** The guard is the last request interceptor that a generator of `BaseApi.ts` registers, so that it runs before the credential is resolved: a refused request causes no login, no refresh and no escalation. A new generator registers it as the last statement before it returns, and a test pins the position in the source and the order at run time.
- **What every path refuses.** A segment that is `.` or `..` after the escapes of the ASCII range are decoded (up to three rounds), the part after a `;` is cut off and the blanks around it are trimmed; a backslash, also escaped; a slash that is written `%2f`; a control character, also escaped; a fragment (a `#` anywhere in the URL, also in the query); a URL that starts or ends with a blank or a control character (also after a query). It reads the path, and those two forms of the whole URL, because the URL parser of the request layer changes or cuts them off: not the authority, the rest of the query or the body. A `url` or a `baseURL` that is not text (a `URL` object, a function, an object with a `toString`, an array) is written once as the text that the request layer writes from it, and the request layer is handed that text, so that what is checked is what is sent.
- **A route with a row says more.** The table of routes (`REQUEST_PATH_ROWS`) is data, one row per route: the segments that start the route, how many names may follow, whether an empty name is refused, and where an escaped slash is the design (the id of a CIMD profile, the next descendent of a service). A row is added only with evidence that it refuses no path that the platform accepts (recorded requests, ids seen on a tenant, the documentation of the platform), and its comment says how strong the evidence is. Where the evidence is thin the row is a maximum depth, which cannot refuse a shorter path. The test builds the boundary cases of a row from the row, so a row has no test of its own to write.
- **The error.** A refusal is a `FrodoError` with the code `REQUEST_PATH_REFUSED` and a fixed text per rule that holds no URL, no value and no name of a slot. It carries no request configuration, so it is never retried.
- **No bypass.** No option, flag or setting turns the guard off: `frodo.factory`, `frodo.rawConfig` and the REST console of a command line are guarded too. A test that replaces the HTTP layer with a fake calls the same function (`assertRequestPath`) in the fake.
- **Preconditions are named.** A function that writes before the request that carries an id in its path asks the guard first with `assertPathBeforeWrites`, so that a refused id writes nothing; a function that can send the request that carries the id first needs nothing. A check that compares a key with a list (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0022-a-platform-defined-object-has-its-own-system-modules-and-a-hard-coded-list.md, one name before the comparison) and an id contract that is not a request (the id of a file of a file set, the name of a remote proxy, the prefix of a type) stay in their modules and say that they are not path guards. Three predicates stay that refuse nothing but decide what a function leaves alone: `deleteCertificates` with `force` does not deactivate a certificate whose listed id is not one name, the pull of the internal roles tells a role whose id is not one name apart from a role whose name no file can have, and an agent type that is not one name is not used for a file or a URL.
- **Open, on purpose.** A `/` inside an id of a route that has no row (a path below the one that is addressed), a blank inside a name, an empty id on a route that has no row (the request is for the collection), the letters that a server may fold into dots or slashes, a redirect that a server answers, and how a server reads a path (not verified) are not covered; a route gets a row when its depth is proved. Two consequences are named plainly. A `?` or a `;` in an id is not a path below the object: the first `?` starts the query, so the id `x?y` addresses the object `x`, and a delete of `x?y` deletes `x` (the per-function checks refused it); a server may cut the path parameters off at a `;` as well, which is not verified. A value that is not text is written into the path as text and sent (`undefined` as `.../undefined`, `null` as `.../null`). The layers that know that a value is an id (the selectors of a command line, the argument schemas of the MCP capabilities) are where such a value is refused; the guard is not.

## Consequences

- A change that adds a route with a known depth adds a row and nothing else; a change that adds a function adds no guard. A change to the rules is a change to this record.
- A caller that hands an id of a person or of a tenant to a function of the library, and meant it as one name, has to refuse a `?` and a `;` itself: before this record the functions did.
- A refusal is raised when the request is made, not at the first statement of the function: a function may already have read, shown progress or built a request. The functions that write first ask the guard before they write.
- A rule that refuses a legal path is a defect and is found by the walk over every recorded request and by the suite that runs the real guard on every request that the library builds.

## Alternatives considered

- A check in each function: it covers the functions that have it, drifts, and cannot tell a legal id that holds a slash from a hostile one.
- One name for every slot: it refuses legal ids (a configuration entity has two names, an IDM feature up to four).
- A switch to turn the guard off for the generic hatches: a lever that is a bypass.
