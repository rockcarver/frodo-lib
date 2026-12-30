---
status: proposed
date: 2026-12-30
decision-makers:
  - maintainers
applies-to:
  - src/ops/security/**
issues:
  - rockcarver/frodo-lib#1327
---

# A security write of the OAuth2 provider sends its hash salt back as it was read

## Context and problem statement

[The writer record](https://github.com/rockcarver/frodo-lib/blob/main/decisions/0044-a-security-mitigation-is-written-only-by-an-allow-listed-writer-to-a-deployment-that-its-row-was-shown-on-journaled-before-the-write-and-read-back-after-it.md) says that a write sends the object that was read with one property set, and that a secret that would travel in the clear refuses. The OAuth2 provider of a realm is one such object, and it holds `advancedOAuth2Config.hashSalt`, which the platform answers on a read and which the replacement of the object has to carry. Refusing would refuse every write of the provider on a deployment that has a salt.

## Decision

- **The writer of the OAuth2 provider sends the hash salt of the provider back exactly as it was read.** It is not a reason to refuse that write. This is an exception to the sentence about secrets of the writer record, for this property of this object only.
- **The salt is never changed, shown or journaled.** The read-back compares every path, so a salt that did not stay the same is reported, by path and never by value. A journal holds the changed property only.
- **Everything else of the writer record stands,** for this object and for every other.

## Consequences

- The salt travels in the request as it travels in the answer of the read, to the deployment it came from and over the same connection.
- Another secret of another object needs a decision of its own.

## Alternatives considered

- Refuse while a salt is set: the provider could then not be mitigated on most deployments.
- Leave the salt out of the request: the replacement of the object may then remove or replace it.
