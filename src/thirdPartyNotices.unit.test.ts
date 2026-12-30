import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isolatedChildEnv } from '../test/support/runWorkers';

/*
 * scripts/third-party-notices.mjs writes the licence notices of the packages
 * whose code is in the build (`npm run build`), and the release publishes them.
 * This test runs its parts on a made up build. The list must be that of the
 * code that ships: a package of package.json that is not in the build does not
 * belong in it, and one that is in the build must not be missing.
 */

type Entry = {
  name: string;
  version: string;
  license?: string;
  source?: string;
  author?: string;
  texts: string[];
};
type Script = {
  COPIED: { name: string; folder: string }[];
  noticeTexts: (folder: string) => string[];
  readmeLicence: (folder: string) => string | null;
  describePackage: (manifest: object) => {
    license?: string;
    source?: string;
    author?: string;
  };
  entriesOfBuild: (root: string, folder: string, lock: object) => Entry[];
  render: (product: string, entries: Entry[]) => string;
};

const SCRIPT = path.join(process.cwd(), 'scripts/third-party-notices.mjs');

let script: Script;
beforeAll(async () => {
  script = (await import(pathToFileURL(SCRIPT).href)) as Script;
});

const made: string[] = [];
const makeTemp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notices-'));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

describe('the notices of a package', () => {
  test('are its licence and notice files, not code that is named like one', () => {
    const dir = makeTemp();
    write(path.join(dir, 'LICENSE'), 'the licence\r\n');
    write(path.join(dir, 'LICENSE-MIT.txt'), 'the other licence');
    write(path.join(dir, 'NOTICE'), 'the notice');
    write(path.join(dir, 'license.js'), 'module.exports = 1');
    write(path.join(dir, 'notes.txt'), 'not a notice');
    write(path.join(dir, 'licenses/x'), 'in a folder');
    expect(script.noticeTexts(dir)).toEqual([
      'the licence',
      'the other licence',
      'the notice',
    ]);
  });

  test('and what its package.json says, without the address of the author', () => {
    expect(
      script.describePackage({
        license: 'MIT',
        repository: { url: 'https://example.com/a.git' },
        author: 'A Person <person@example.com> (https://example.com)',
      })
    ).toEqual({
      license: 'MIT',
      source: 'https://example.com/a.git',
      author: 'A Person',
    });
    expect(
      script.describePackage({
        licenses: [{ type: 'MIT' }, { type: 'ISC' }],
        author: { name: 'B', email: 'b@example.com' },
      })
    ).toEqual({ license: 'MIT OR ISC', source: undefined, author: 'B' });
  });
});

describe('a licence that is only in the README', () => {
  const GRANT = 'Permission is hereby granted, free of charge, to any person';
  const folderWith = (readme: string) => {
    const dir = makeTemp();
    write(path.join(dir, 'Readme.md'), readme);
    return dir;
  };

  test.each([
    [
      'a heading with #',
      `# a\n\ntext\n\n## License \n\n(The MIT License)\n\n${GRANT}\n`,
    ],
    [
      'an underlined heading',
      `a\n=\n\nLicense\n-------\n\n(The MIT License)\n\n${GRANT}\r\n`,
    ],
  ])('is the section below %s', (_, readme) => {
    expect(script.readmeLicence(folderWith(readme))).toBe(
      `(The MIT License)\n\n${GRANT}`
    );
  });

  test('ends at the next heading, without link definitions and with its characters', () => {
    const readme = `## License\n\nCopyright (c) A &lt;a&gt;\n\n${GRANT}\n\n[x]: https://example.com\n\n## Bugs\n\nnone\n`;
    expect(script.readmeLicence(folderWith(readme))).toBe(
      `Copyright (c) A <a>\n\n${GRANT}`
    );
  });

  test.each([
    ['names a licence without its text', '## License\n\nMIT\n'],
    ['has no licence section', `## Usage\n\n${GRANT}\n`],
  ])('is not taken from a README that %s', (_, readme) => {
    expect(script.readmeLicence(folderWith(readme))).toBeNull();
  });

  test('is not looked for in a folder without a README', () => {
    expect(script.readmeLicence(makeTemp())).toBeNull();
  });
});

describe('a run that cannot write the file', () => {
  test('warns and passes, and leaves no file of an earlier run behind', () => {
    const root = makeTemp();
    write(path.join(root, 'package.json'), '{"name":"x","version":"1.0.0"}');
    write(path.join(root, 'package-lock.json'), '{"packages":{}}');
    write(path.join(root, 'THIRD-PARTY-NOTICES.txt'), 'of an earlier run');
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: root,
      encoding: 'utf8',
      env: isolatedChildEnv(),
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      '::warning::THIRD-PARTY-NOTICES.txt was not written'
    );
    expect(fs.existsSync(path.join(root, 'THIRD-PARTY-NOTICES.txt'))).toBe(
      false
    );
  });
});

describe('the notices file', () => {
  test('holds the packages of the build, not those of the lockfile', () => {
    const root = makeTemp();
    write(
      path.join(root, 'dist/index.mjs.map'),
      JSON.stringify({
        sources: ['../src/index.ts', '../node_modules/a/index.js'],
      })
    );
    write(
      path.join(root, 'node_modules/a/package.json'),
      JSON.stringify({ license: 'MIT' })
    );
    write(path.join(root, 'node_modules/a/LICENSE'), 'Copyright A');
    write(
      path.join(root, 'node_modules/tool/package.json'),
      JSON.stringify({ license: 'MIT' })
    );
    write(
      path.join(root, 'dist/index.d.mts.map'),
      JSON.stringify({ sources: ['../node_modules/types-only/index.d.ts'] })
    );
    write(
      path.join(root, 'node_modules/types-only/package.json'),
      JSON.stringify({ license: 'MIT' })
    );
    const entries = script.entriesOfBuild(root, 'dist', {
      packages: {
        'node_modules/a': { version: '1.0.0' },
        'node_modules/tool': { version: '1.0.0' },
        'node_modules/types-only': { version: '2.0.0' },
      },
    });
    expect(entries).toEqual([
      expect.objectContaining({
        name: 'a',
        version: '1.0.0',
        texts: ['Copyright A'],
      }),
      expect.objectContaining({ name: 'types-only', version: '2.0.0' }),
    ]);
  });

  test('names each package with its version and text, and says when it ships none', () => {
    const text = script.render('p 1.0.0', [
      { name: 'b', version: '2.0.0', license: 'ISC', author: 'B', texts: [] },
      { name: 'a', version: '1.0.0', license: 'MIT', texts: ['Copyright A'] },
    ]);
    expect(text).toContain('hold code of the 2 packages below');
    expect(text.indexOf('a 1.0.0\nLicence: MIT')).toBeLessThan(
      text.indexOf('b 2.0.0\nLicence: ISC')
    );
    expect(text).toContain('Copyright A');
    expect(text).toContain(
      'ships no licence file. Its package.json names the licence ISC and the author B.'
    );
  });

  test('has the licence of every piece of copied code in the repository', () => {
    for (const { folder } of script.COPIED) {
      expect(
        script.noticeTexts(path.join(process.cwd(), folder)).length
      ).toBeGreaterThan(0);
    }
  });
});
