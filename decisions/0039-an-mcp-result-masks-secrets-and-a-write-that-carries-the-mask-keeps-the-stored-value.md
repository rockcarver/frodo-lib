---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/mcp/**
  - src/utils/secrets/**
  - src/api/**
issues:
  - rockcarver/frodo-lib#1486
seal: sha256-g1:52765bcf8bc2bb5f6443738cabd4e8ec31fec5d0d87015af88d26424caf82aea
---

# An MCP result masks secrets, and a write that carries the mask keeps the stored value or sends nothing

## Context and problem statement

An agent that is connected to a tenant through MCP reads configuration, and what it reads goes into the context of a model. A tenant can answer with a password, a key or a private key among the settings. An agent also writes back what it has read, so a value that is only hidden would be overwritten by whatever hides it.

## Decision

- **A result of the MCP tool runtime shows a secret as `<frodo:masked>`.** Secrets are told by the rules of `src/utils/secrets`: the names that a file is made safe by, a few unambiguous names that only a result hides, places, pairs and shapes. `null`, an empty text, a reference that is filled in later and an encrypted value (`$crypto`) stay. A result that cannot be read is not shown.
- **A call says what its result is, in its own metadata entry.** A call that makes a new secret returns it (`unmaskedResult`). A call that answers with a secret as a whole, such as reading a secret value, is masked entirely (`secretResult`).
- **Only the person who starts the server can show the secrets**, with the state option `showSecretsInToolResults`. It is off by default, is read from no environment, file or profile, and no tool sets it. Only this option shows in a tool result a secret that would be masked ([core 0033](core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md), secrets are never exported in the clear).
- **A write that carries `<frodo:masked>` keeps the stored value only for the same object at the same destination, or nothing is sent.** The same object is the one at the address of the write, and only an update of an object that exists can keep a value. This is one step of the request layer, for every write of the library.
- **A write that keeps a value moves nothing.** It is refused when it changes or adds a member that names a destination (a host, URL, endpoint, server, address, port, domain, issuer or proxy) or a value that is an absolute URL. Leaving a destination out is no change. A new list entry with its own secret, beside entries that keep theirs, is not looked at.
- **An encrypted entry of an export in an argument is the mask.** No call of the tool runtime encrypts or opens one ([core 0033](core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)), and one in a result is masked.
- **Nothing is guessed.** A write is refused when the object has no stored value at that place, when a list entry cannot be matched to one stored entry (by its names or, when it has none, by its place with nothing else of it changed), or when the mask stands inside a longer text that is not a JSON text.

## Consequences

- A function that writes needs no code for the mask. A read of the object goes before a write that carries it.
- The text `<frodo:masked>` cannot be stored in a tenant.
- An agent cannot copy an object with its secrets to a new one, or point it somewhere else and keep them: a person gives the value, or starts the server with the secrets shown.
- A destination that no name and no URL shows as one can change while a value is kept. Adding its name is a security fix.
- A secret that the rules do not know is shown, and an agent that may run scripts on the tenant can read anything. Adding a name is a security fix.

## Alternatives considered

- A table of which function reads what each write changes: it has to follow every function, and one that is missed sends the mask.
- Leave the member out of a result: an agent that writes the object back removes the secret.
- Keep the value wherever the write sends it: the library would carry a secret that the agent never saw to a place that the agent chose.
