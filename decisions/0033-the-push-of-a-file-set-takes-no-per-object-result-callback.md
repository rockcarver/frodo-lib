---
status: proposed
date: 2026-12-21
decision-makers:
  - maintainers
applies-to:
  - src/ops/**
issues:
  - rockcarver/frodo-lib#1204
  - rockcarver/frodo-lib#1114
---

# The push of a file set takes no per-object result callback

## Context and problem statement

https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md (naming and results) says that a new function takes no per-object result callback. Its known deviations excuse one thing: the shipped `pushKbaConfig` and the engine function `mergeAndWriteList` keep passing their callbacks, so that no shipped signature changes, until the heritage import functions are moved. The KBA push passes no callback to heritage code at all. The engine told the callback itself, in two functions, `mergeAndWriteSingleton` and `mergeAndWriteList`, so the deviation did not wait for any move. The outcomes of a push already say what a caller needs for its exit code.

## Decision

- **A push of a file set takes no per-object result callback and no left-out callback.** This holds for the facade methods `push...`, for the module functions behind them, for the registry type of a push (`FileSetPush`) and for the engine functions that a push is made with (`mergeAndWriteSingleton` and `mergeAndWriteList`).
- **The outcomes say how a push ended.** One `PushOutcome` for each object gives its id and, for a failure, its error, or why it was skipped. A caller sets its exit code from them. A type that has more to tell says it as data in its outcome, decided in the step of that type, and never through a callback.
- **The heritage callbacks stay until their functions are moved.** The `resultCallback` of the import, export and delete functions is not touched, and neither are the callback parameters of `runPerObject`, which no push passes.
- **This record replaces one paragraph of the naming record:** the one that begins "On the maintainer's decision of 2026-11-27 the shipped `pushKbaConfig` and the engine function `mergeAndWriteList` keep the pass-through of their callbacks". That deviation ends here, and the rule "A new function takes no per-object result callback" holds for those two functions as well. The naming record is accepted and sealed and is not edited. The record does not list it in `supersedes`, because that would retire the whole of it.

## Consequences

- `pushKbaConfig` takes the reader only. A call with a second argument no longer compiles in TypeScript. In JavaScript the argument is ignored and the callback is never called, with no error and no warning. The function exists only in the 5.0.0 prereleases, and `MIGRATION.md` has the entry.
- What the callback was told for a success, the answer of the tenant to the write, is not returned. A caller that needs it reads the entity again.
- Two accepted core records still say that the per-object results include "the result callback as for the other imports" (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md, the library turns configuration into file sets through the type's own read and write) and "through callbacks, as for the other imports" (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0024-the-library-turns-configuration-into-file-sets-and-back-and-never-touches-the-file-system.md, the library turns configuration into file sets and back). So does the glossary of https://github.com/rockcarver/frodo-lib/issues/1114. For a push they are read through this record. Whether they change is for the maintainers, in both repositories.
- Reversible while the record is proposed: a revert of the change brings the optional parameters back in the next prerelease.

## Alternatives considered

- Keep the callback on `pushKbaConfig` until the heritage functions are moved: it keeps a deviation that serves no heritage code, and a registry push that advertises a callback no other push takes.
- Deprecate the parameter for one prerelease first: the function exists only in prereleases and the forward would stay alive for nothing.
