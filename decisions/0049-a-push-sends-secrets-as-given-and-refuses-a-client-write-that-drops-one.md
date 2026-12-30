---
status: accepted
date: 2026-12-28
decision-makers:
  - maintainers
applies-to:
  - src/ops/OAuth2ClientOps.ts
  - src/ops/ApplicationOps.ts
  - src/ops/internal/**
seal: sha256-g1:9dddbe3d42d751a3184e235315192f8c75e245f213d9159d9d4d368093f827a1
---

# A push sends a secret only as its file and variables give it, and refuses a client write that would drop one

## Context and problem statement

A push writes a whole object, so a write that leaves a secret out, or sends something else in its place, can change or remove what the tenant holds. A file of a push names secrets by variables ([core 0032](core/0032-secrets-are-said-in-one-library-module-and-every-pull-says-what-it-does-with-them.md)), and some objects use no secret at all.

## Decision

- **Nothing half filled is sent.** A placeholder without a value is the error of its file, and nothing is sent for it (in a script or text file that a push reads beside a JSON file, only a name that the state holds is a placeholder, [record 0036](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0036-a-push-of-a-file-set-takes-a-placeholder-for-any-value-and-never-for-the-name-of-a-member.md)).
- **What stands for a secret is never stored.** The mask of an MCP result ([record 0039](0039-an-mcp-result-masks-secrets-and-a-write-that-carries-the-mask-keeps-the-stored-value.md)) and an encrypted entry of an export ([core 0033](core/0033-secrets-are-never-exported-in-the-clear-exports-encrypt-them.md)) are not written to a tenant as they stand. A value that a person wrote into a file is sent, except where a type refuses it: the authentication settings take a shared secret only from a variable or a reference, and a SAML provider takes no reference to an ESV at a secret.
- **The pushes of OAuth2 clients and of applications never let a variable empty a client secret.** They refuse the file of a client, the client file of an application included, in which a placeholder at a secret member fills to an empty value.
- **A client that uses no secret keeps the stored one.** For a client whose method uses none, or whose secret a secret label supplies, a file without a secret is sent with `null` there, on which Cloud keeps the stored secret.
- **A client that needs its secret and has none in its file is refused,** and nothing is written for it, because the write replaces the client.
- **A client write that is sent again,** because the server refused an attribute, never leaves out the secret that the file holds or, for a client without one, its secret label.
- **The error of a refused write of a client holds the status and the answer of the server,** not the request that was sent.
- **A new push whose write replaces an object with a secret** keeps these rules for it and adds its cases to the tests.

## Consequences

- A push fails where a value is missing, also in a pipeline that expected the stored value to stay: the variable has to be given.
- Tests, in `src/ops/`: `OAuth2ClientOps.oauth2ClientsFileSet`, `ApplicationOps.applicationsPush`, and `ConfigTypeRegistry.secretRoundTrips` (for a type that writes variables, a push without a value fails).
