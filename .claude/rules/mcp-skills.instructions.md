---
paths:
  - "src/mcp/skills/**"
---
<!-- Generated: do not edit. Source: .github/instructions/mcp-skills.instructions.md. Regenerate with: node scripts/generate-claude-rules.mjs -->

# Skills that the MCP server serves

A skill is a folder with a `SKILL.md` that the Frodo MCP server serves to AI agents. It is not a capability (an entry of the library's catalog) and not a tool, and it is not one of the contributor skills in `.claude/skills` ([the words](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md)). The full guide is [Writing a skill for the MCP server](https://github.com/rockcarver/frodo-lib/blob/main/CONTRIBUTE.md#writing-a-skill-for-the-mcp-server) in `CONTRIBUTE.md`; read it before you change anything here.

- **Layout.** `src/mcp/skills/<skill-name>/SKILL.md` (under 500 lines), `references/*.md|json` (each at most 40 KB, one level deep, each linked from `SKILL.md`) and `provenance.json` (every skill has one). Only `.md` and `.json` files: no scripts, no hidden files. `src/mcp/skills/_template/` is the template; a folder that starts with `_` is never a skill.
- **Frontmatter.** `name` (equal to the folder), `description` (at most 400 characters: what it does, then when to use it), `license: MIT`, and `metadata` with `authors` (GitHub logins), `frodo-requires` and optional `frodo-optional` (capability ids). No other key, and never `frodo-status` or `frodo-content-digest`.
- **Tools and ids only.** The text names capabilities by id and uses the tools of the server. No shell command, no `frodo` command line, no tool of another server. Read before write; state the plan and wait for the user's go before a write, because the server has no confirm step; stop on a refusal; never change a policy or a profile.
- **Public text.** Sample data only (alpha, bravo, matrix, zion). No secret, e-mail address, internal host, customer or tenant name, private repository name, copyright line, HTML comment or invisible character.
- **`provenance.json` never names a private repository, path or host.** Its digests come from the check script, never from your hand: `node scripts/check-mcp-skill.mjs <folder> --digest` prints the digest of a folder, and `node scripts/check-mcp-skill.mjs <folder>` prints every problem (`npm run test:only -- src/mcp/skills` runs it on every skill against the ids of the library). Print `upstreamDigest` from the original copy before you adapt it.
- **A person reads every byte.** An agent's review is a second opinion and never approves or merges. Change nothing outside the folder of the skill in the same pull request.
