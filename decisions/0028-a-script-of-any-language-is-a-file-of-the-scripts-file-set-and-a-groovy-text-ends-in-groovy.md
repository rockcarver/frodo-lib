---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/ops/ScriptOps.ts
  - src/ops/JourneyOps.ts
seal: sha256-g1:7c4012e50299d34064dd6c6d459354b8a24e4621fca9164dde194d24bb27c98b
---

# A script of any language is a file of the scripts file set, and the text of a Groovy script ends in .groovy

## Context and problem statement

On 2026-12-17 the scripts file set wrote only the JavaScript scripts and skipped the others with a finding, although ForgeOps and Classic tenants hold Groovy scripts, the journeys that a tenant holds name them, and a journey that names a script without a file cannot be pushed from files. The folders that people already have hold Groovy texts in `.js` files, and the push has never looked at the ending of a file.

## Decision

- Every script of the scripts type has its two files, the JSON and the text, whatever its language, in the pull of the scripts and in the scripts that the pull of the journeys carries, because [a configuration type has one owner in every layer](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md) and the owner of the scripts is the scripts module, whatever the language of a script. No script is left out for its language or because it is a default script.
- The text file ends in `.groovy` for a script whose language is exactly the text `GROOVY`, and in `.js` for every other language, for a script with no language and for a language that is not a plain value of the script itself. One comparison decides it, so that the language never puts a character into a path. The language stays in the JSON as the tenant has it. A language that is a value of the script itself and is not a text (a number, a list, an object) is no language at all: the script is a `not-of-type` finding and has no file, as every script that was not JavaScript was before this record.
- The ending is a name and nothing more. A push takes the language from the JSON and the text from the file that the JSON refers to, whatever the ending of that file is, and never infers the one from the other: a tree whose Groovy texts are in `.js` files pushes as it did.
- The name of the text file is budgeted for the ending that it gets ([a name that does not fit is shortened and ends with a checksum](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md)), so a script that ends in `.js` keeps the file name that it had. The name of the file is a function of the name and the language of the script.
- A pull never removes the file of an earlier ending, and a script whose language changes leaves the file of its old ending behind, unreferenced; only a caller that cleans the folders that a file set owns removes it.

## Consequences

- The first pull over a tree that an earlier pull wrote changes the reference in the JSON of each Groovy script and adds its text file, and the old `.js` stays until a clean. A person who edited that file has to edit the new one, and a folder that another tool also writes, with `.js` for every language, changes ending when the tools take turns. The change is in `MIGRATION.md`.
- Writing these files is outside the three differences from the old command line files that [the record on file sets through the type's own read and write](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md) allows, and this record is the decision that it asks for. The pull and push of the journeys are [experimental](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0019-experimental-features-are-not-bound-by-compatibility-records.md); those of the scripts are not.
- A language that the tenant may add later gets `.js` until a record gives it an ending.

## Alternatives considered

- `.js` for every language, the layout of the files that were written before: nothing is renamed and no old file is left behind, but a Groovy text sits in a file that is named for another language.
- The language from the ending of the file: wrong for every tree that was written before, and the name of a file would change what a tenant is sent.
