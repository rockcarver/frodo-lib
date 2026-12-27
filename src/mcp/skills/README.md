# Skills for the Frodo MCP server

This folder holds one folder for each skill that the Frodo MCP server will serve to AI agents. A skill is a folder with a
`SKILL.md` (and, when it needs them, `references/` and a `provenance.json`). See the folder listing for the skills that
are here.

- `_template/` is the sample to copy: `cp -r src/mcp/skills/_template src/mcp/skills/<skill-name>`. A folder whose name
  starts with `_` is not a skill and is never served.
- This file, and the tests that sit next to the folders, are not part of any skill.

## How to add or change a skill

Read the guide first:
[Writing a skill for the MCP server](https://github.com/rockcarver/frodo-lib/blob/main/CONTRIBUTE.md#writing-a-skill-for-the-mcp-server)
in `CONTRIBUTE.md`. Then check your folder from the root of the repository:

```console
node scripts/check-mcp-skill.mjs src/mcp/skills/<skill-name>
node scripts/check-mcp-skill.mjs src/mcp/skills/<skill-name> --digest
```

The first command prints every problem it finds and exits 1 when there is one. The second prints the content digest that
`provenance.json` holds. The folder test (`npm run test:only -- src/mcp/skills`) runs the same check on every folder.

A program checks the format and known patterns only. A person reads every byte of a skill before it merges.

Serving skills through the MCP server, the generator that builds them into the library and the accredited status come in
later pull requests.
