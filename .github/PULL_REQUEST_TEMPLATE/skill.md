## The skill

What it does, in one or two sentences:

- Folder: `src/mcp/skills/<skill-name>/`
- Where it came from: written for this repository, or a public repository (link and commit), or a private repository (do not name it; its commit and tree ids are in `provenance.json`)
- What I adapted: the numbers of the checklist items in the guide, or "nothing"
- What I tested: the client and the model, and what I asked it (no tenant names)

## Checklist

- [ ] I followed the rules of [Writing a skill for the MCP server](https://github.com/rockcarver/frodo-lib/blob/main/CONTRIBUTE.md#writing-a-skill-for-the-mcp-server): files, names, sizes, frontmatter.
- [ ] I went through the adaptation checklist of that section.
- [ ] `node scripts/check-mcp-skill.mjs src/mcp/skills/<skill-name>` prints no problem, and `npm run test:only -- src/mcp/skills` passes.
- [ ] `provenance.json` names no private repository, path or host, and its digests are the ones that `node scripts/check-mcp-skill.mjs <folder> --digest` prints (`upstreamDigest` from the original copy, before I adapted it).
- [ ] No file holds a secret, a host, a customer or tenant name, or anything but sample data (alpha, bravo, matrix, zion).
- [ ] Every login in `metadata.authors` agreed to be named.
- [ ] I read the text as instructions that an agent will follow: none hides a step, skips the user's go before a write, or sends data elsewhere.
- [ ] This pull request changes nothing outside `src/mcp/skills/<skill-name>/`.

## Evaluation (optional)

Three tasks that a user would ask, each run with and without the skill, and what changed:
