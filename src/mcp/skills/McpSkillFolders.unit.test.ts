/**
 * Run tests
 *
 *        npm run test:only src/mcp/skills/McpSkillFolders
 *
 * Every folder below `src/mcp/skills/` is a skill that the Frodo MCP server is to serve (the folder `_template` is the
 * exception: it is the copy that a contributor starts from, and it is never served). This test runs the check script
 * `scripts/check-mcp-skill.mjs` on each of them, against the ids that the library really has: the capability inventory of
 * the facade, without the `utils` domain, which is the inventory that the MCP server of the CLI builds by default. It also
 * keeps the names that the script knows (the five tools of the server) equal to the names that the server registers, and the
 * digest that the guide prints for the template equal to the digest that the script computes. Unit test: no tenant, no
 * recordings.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { frodo } from '../../lib/FrodoLib';
import { buildCapabilityInventory } from '../CapabilityRegistry';
import { buildToolManifest } from '../ToolManifest';

type Files = Record<string, string>;
type Checker = {
  FRODO_TOOL_NAMES: string[];
  normalizeForDigest: (text: string, filePath: string) => string;
  checkSkillFolder: (
    files: unknown,
    options?: unknown
  ) => {
    problems: { path: string; rule: string; message: string }[];
    digest: string;
  };
  readSkillFolder: (folder: string) => {
    files: Files;
    problems: { path: string; rule: string; message: string }[];
  };
};

const ROOT = process.cwd();
const SKILLS = path.join(ROOT, 'src', 'mcp', 'skills');
const TEMPLATE = path.join(SKILLS, '_template');
let checker: Checker;
let ids: string[];

beforeAll(async () => {
  checker = (await import(
    pathToFileURL(path.join(ROOT, 'scripts', 'check-mcp-skill.mjs')).href
  )) as Checker;
  ids = buildCapabilityInventory(frodo, { includeUtils: false }).map(
    (capability) => capability.id
  );
});

/** The folders below `src/mcp/skills/`, the template included. */
const skillFolders = () =>
  fs
    .readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
const published = () => skillFolders().filter((name) => !name.startsWith('_'));

/** The files (not folders) at the top of `src/mcp/skills/`. */
const topLevelFiles = () =>
  fs
    .readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => entry.name);
/** What may not be there: everything but the README and the unit tests of the check. */
const strays = (names: string[]) =>
  names.filter(
    (name) => name !== 'README.md' && !/\.unit\.test\.ts$/.test(name)
  );

function check(name: string) {
  const read = checker.readSkillFolder(path.join(SKILLS, name));
  const result = checker.checkSkillFolder(read.files, {
    ids,
    folderName: name,
  });
  return {
    files: read.files,
    problems: [...read.problems, ...result.problems],
    digest: result.digest,
  };
}

describe('the skills of the repository', () => {
  test('the catalog of the facade is what the check reads the ids from (so the test is not vacuous)', () => {
    expect(ids.length).toBeGreaterThan(500);
    expect(ids).toContain('authn.journey.readJourney');
    expect(ids.every((id) => !id.startsWith('utils.'))).toBe(true);
  });

  test('the template is there, and it is the only folder that starts with an underscore', () => {
    expect(fs.existsSync(path.join(TEMPLATE, 'SKILL.md'))).toBe(true);
    expect(skillFolders().filter((name) => name.startsWith('_'))).toEqual([
      '_template',
    ]);
  });

  test.each(['_template', ...published()])(
    'the folder %s follows the guide, against the ids of the library',
    (name) => {
      expect(check(name).problems).toEqual([]);
    }
  );

  test('the name in SKILL.md of every published skill is the name of its folder', () => {
    // there is no published skill yet, so this loop is empty until the first one is added
    for (const name of published()) {
      const line = check(name)
        .files['SKILL.md'].split('\n')
        .find((l) => l.startsWith('name:'));
      expect(line).toBe(`name: ${name}`);
    }
  });

  test('the only files at the top of the folder of the skills are the README and the tests', () => {
    expect(strays(topLevelFiles())).toEqual([]);
    expect(topLevelFiles()).toContain('README.md');
  });

  test('a stray file at the top of the folder is found (negative control on a listing)', () => {
    const listing = topLevelFiles();
    for (const name of [
      'notes.md',
      'readme.md',
      'README.txt',
      'index.ts',
      'SKILL.md',
      'provenance.json',
      '.DS_Store',
      'Other.test.ts',
    ]) {
      expect(strays([...listing, name])).toEqual([name]);
    }
    expect(strays([...listing, 'README.md', 'X.unit.test.ts'])).toEqual([]);
  });

  test('the README is not part of any skill: no skill folder holds one at its top, and the check refuses it there', () => {
    for (const name of skillFolders()) {
      expect(fs.existsSync(path.join(SKILLS, name, 'README.md'))).toBe(false);
    }
    const { files } = check('_template');
    const refused = (name: string) =>
      checker
        .checkSkillFolder(
          { ...files, [name]: '# Readme\n' },
          { ids, folderName: '_template' }
        )
        .problems.filter((p) => p.path === name)
        .map((p) => p.rule);
    expect(refused('README.md')).toEqual(['path-characters']);
    expect(refused('readme.md')).toEqual(['file-layout']);
  });

  test('the README points to the guide by its full address and lists no skill', () => {
    const readme = fs.readFileSync(path.join(SKILLS, 'README.md'), 'utf8');
    expect(readme).toContain(
      'https://github.com/rockcarver/frodo-lib/blob/main/CONTRIBUTE.md#writing-a-skill-for-the-mcp-server'
    );
    expect(readme).toContain('node scripts/check-mcp-skill.mjs');
    expect(readme).toContain('--digest');
    expect(readme.split('\n').length).toBeLessThan(40);
    for (const name of published()) expect(readme).not.toContain(name);
  });
});

describe('the template', () => {
  test('is a skill that passes every rule, with the ids that its text names declared', () => {
    const result = check('_template');
    expect(result.problems).toEqual([]);
    expect(result.files['SKILL.md']).toContain('frodo-requires:');
  });

  test('its provenance file carries the digest of its files (the one that --digest prints)', () => {
    const { files, digest } = check('_template');
    expect(JSON.parse(files['provenance.json'])).toEqual({
      schema: 1,
      origin: 'authored-here',
      contentDigest: digest,
    });
  });

  test('its digest, and the hash of each of its files, are the values that the guide prints for the test vector', () => {
    const guide = fs.readFileSync(path.join(ROOT, 'CONTRIBUTE.md'), 'utf8');
    const { files, digest } = check('_template');
    expect(guide).toContain(digest);
    for (const filePath of Object.keys(files).filter(
      (p) => p !== 'provenance.json'
    )) {
      const hash = createHash('sha256')
        .update(checker.normalizeForDigest(files[filePath], filePath), 'utf8')
        .digest('hex');
      expect(guide).toContain(`${hash}  ${filePath}`);
    }
  });

  test('its folder holds nothing that the guide does not allow', () => {
    const { files } = check('_template');
    expect(Object.keys(files).sort()).toEqual([
      'SKILL.md',
      'provenance.json',
      'references/node-notes.md',
    ]);
  });
});

describe('the names that the script knows', () => {
  test('the tools that skills may name are the tools that the server registers', () => {
    const manifest = buildToolManifest(
      buildCapabilityInventory(frodo, { includeUtils: false })
    );
    const registered = [
      manifest.discoveryTool.toolName,
      ...(manifest.canonicalTools ?? []).map((tool) => tool.toolName),
    ].sort();
    expect([...checker.FRODO_TOOL_NAMES].sort()).toEqual(registered);
  });
});

describe('the check finds a fault in a real skill when one is made (negative controls)', () => {
  /** The template, changed in memory: the folder on disk is never written. */
  const broken = (change: (files: Files) => void) => {
    const { files } = check('_template');
    const copy: Files = { ...files };
    change(copy);
    return checker
      .checkSkillFolder(copy, { ids, folderName: '_template' })
      .problems.map((p) => p.rule);
  };

  test('an id that the library does not have', () => {
    expect(
      broken((f) => {
        f['SKILL.md'] = f['SKILL.md'].replace(
          /authn\.journey\.readJourney\b/g,
          'authn.journey.readJourneyNope'
        );
      })
    ).toContain('capability-unknown');
  });

  test('an id of the library that was left out of the lists', () => {
    expect(
      broken((f) => {
        f['SKILL.md'] += '\nAlso use `authn.node.readNode`.\n';
      })
    ).toContain('capability-undeclared');
  });

  test('an edit that the digest in provenance.json does not follow', () => {
    expect(
      broken((f) => {
        f['references/node-notes.md'] += '\nOne more line.\n';
      })
    ).toContain('provenance-digest-mismatch');
  });

  test('a file that the guide forbids', () => {
    expect(
      broken((f) => {
        f['scripts/run.sh'] = 'echo hi\n';
      })
    ).toContain('scripts-folder');
  });

  test('text that is not public', () => {
    expect(
      broken((f) => {
        f['references/node-notes.md'] += '\nAsk bob@example.com.\n';
      })
    ).toContain('email');
  });
});
