---
status: accepted
date: 2026-12-25
decision-makers:
  - maintainers
applies-to:
  - src/utils/ProxyAgentUtils.ts
  - src/api/BaseApi.ts
  - package.json
issues:
  - rockcarver/frodo-lib#982
seal: sha256-g1:24b3b0823c5376d10a7fa6dae9d7da4345d03d0b74f4794618f7b4c9569b3e29
---

# A proxy setting names a proxy server, and no proxy auto-config script is run

## Context and problem statement

A proxy setting could also name a proxy auto-config (PAC) script (`pac+...`), which the library fetched and ran to choose the proxy. That came with a dependency and was never asked for, documented or tested, and it put a script interpreter and several clients for fetching the script into the published package.

## Decision

- A proxy setting is the URL of a proxy server: HTTP, HTTPS or SOCKS. The library fetches and runs no PAC script, and ships no package whose only use is to do so.
- A setting that names a PAC script (`pac+` and the scheme of the script's address) is refused before the request is sent, with a message that says what to set instead. It is never ignored and the request is never sent without a proxy in its place. A request that the setting does not apply to (another protocol, or a host on the no-proxy list) is sent as with any other proxy setting.
- The library chooses the agent for a proxy itself and depends on the agents for the proxy protocols it supports, not on a package that bundles every protocol.
- Where [0017](0017-proxy-support-is-guarded-by-a-short-named-set-of-tests.md) speaks of the proxy dependency, it means those agents, `agent-base` and `proxy-from-env`. Its tests guard them and the choice between them, and hold the refusal.

## Consequences

- A user of a PAC script sets the proxy that the script names and lists the hosts that need no proxy. A script that picks different proxies for different hosts has no full replacement.
- Support for another proxy protocol is added here, with its agent and a test.

## Alternatives considered

- Keep the bundling package and replace its PAC part by an empty stub at build time: the packages would stay in the dependency tree, with their advisories to follow, and the build would differ from the sources that the tests run.
- Drop only the FTP form of the script address: it keeps the interpreter and most of the packages for a feature without a known user.
