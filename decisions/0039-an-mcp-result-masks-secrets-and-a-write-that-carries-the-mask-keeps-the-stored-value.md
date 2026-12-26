---
status: proposed
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/mcp/**
  - src/utils/secrets/**
  - src/api/**
issues:
  - rockcarver/frodo-lib#1486
---

# An MCP result masks secrets, and a write that carries the mask keeps the stored value or sends nothing

## Context and problem statement

An agent that is connected to a tenant through MCP reads configuration, and what it reads goes into the context of a model. A tenant can answer with a password, a key or a private key among the settings. An agent also writes back what it has read, so a value that is only hidden would be overwritten by whatever hides it.

## Decision

- **A result of the MCP tool runtime shows a secret as `<frodo:masked>`.** Secrets are told by the rules of `src/utils/secrets`, with the names that a file is made safe by. `null`, an empty text, a reference that is filled in later and an encrypted value (`$crypto`) stay. A result that cannot be read is not shown.
- **A call that makes a new secret returns it.** Such a capability says so in its own metadata entry (`returnsNewSecret`), one reviewed entry each.
- **Only the person who starts the server can show the secrets**, with the state option `showSecretsInToolResults`. It is off by default, is read from no environment, file or profile, and no tool sets it. This is the one place where a secret is printed in the clear on request (core 0013, secrets are never exported in the clear).
- **A write that carries `<frodo:masked>` keeps the stored value of the same object, or nothing is sent.** The same object is the one at the address of the write, and only an update of an object that exists can keep a value. This is one step of the request layer, for every write of the library.
- **Nothing is guessed.** A write is refused when the object has no stored value at that place, when an entry of a list cannot be matched to one stored entry, or when the mask stands inside a longer text.

## Consequences

- A function that writes needs no code for the mask. A read of the object goes before a write that carries it.
- The text `<frodo:masked>` cannot be stored in a tenant.
- An agent cannot copy an object with its secrets to a new one: a person gives the value, or starts the server with the secrets shown.
- An agent that changes where an object sends its secret, such as the host of a connector, and keeps the mask, sends the stored secret there, as it does when the platform keeps an encrypted value.
- A secret whose name the rules do not know is shown. Adding the name is a security fix.

## Alternatives considered

- A table of which function reads what each write changes: it has to follow every function, and one that is missed sends the mask.
- Leave the member out of a result: an agent that writes the object back removes the secret.
