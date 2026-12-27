import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

/*
 * Pins how .github/workflows/pipeline.yml uses the change classifier
 * (.github/scripts/classify-changes.sh): the required check names stay the
 * same, the "Detect code changes" step fails safe, the "Validate guidance" job
 * covers every test that reads a guidance file, and "Test gate" fails when
 * guidance was expected and did not succeed. It runs the real shell of the
 * "Test gate" step and of the classify step with the workflow expressions
 * filled in. Core 0012 and core 0016, PIPELINE.md.
 */

const ROOT = process.cwd();
const WORKFLOW = fs.readFileSync(
  path.join(ROOT, '.github/workflows/pipeline.yml'),
  'utf8'
);
const CLASSIFIER = path.join(ROOT, '.github/scripts/classify-changes.sh');

const bash = spawnSync('bash', ['--version']);
const bashTest = bash.status === 0 ? test : test.skip;

/** The text of one job, from its key to the next job. */
function job(id: string): string {
  const lines = WORKFLOW.split('\n');
  const start = lines.findIndex((l) => l === `  ${id}:`);
  if (start < 0) throw new Error(`pipeline.yml has no job "${id}"`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/** The value of a key of the job itself (four spaces of indent). */
function jobField(id: string, key: string): string | undefined {
  const m = job(id).match(new RegExp(`^ {4}${key}:[ \\t]*(.*)$`, 'm'));
  return m?.[1].trim();
}

/** The shell of the `run: |` block of the step with this name, dedented. */
function stepScript(id: string, stepName: string): string {
  const lines = job(id).split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (at < 0) throw new Error(`job "${id}" has no step "${stepName}"`);
  const run = lines.findIndex((l, i) => i > at && /^\s+run: \|\s*$/.test(l));
  if (run < 0) throw new Error(`step "${stepName}" has no run block`);
  const indent = lines[run].match(/^\s*/)![0].length + 2;
  const body: string[] = [];
  for (let i = run + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== '' && line.match(/^\s*/)![0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

/** Fills the `${{ ... }}` expressions of a script from a table. */
function fill(script: string, values: Record<string, string>): string {
  return script.replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr: string) => {
    if (!(expr in values)) {
      throw new Error(`the test does not know the expression ${expr}`);
    }
    return values[expr];
  });
}

describe('pipeline.yml', () => {
  test('has no paths-ignore on the pull request trigger (record 0012)', () => {
    const on = WORKFLOW.slice(
      WORKFLOW.indexOf('\non:'),
      WORKFLOW.indexOf('\njobs:')
    );
    const pr = on.slice(on.indexOf('  pull_request:'), on.indexOf('  push:'));
    expect(pr).toContain('pull_request:');
    expect(
      pr
        .split('\n')
        .filter((l) => !l.trim().startsWith('#'))
        .join('\n')
    ).not.toContain('paths-ignore');
  });

  test('keeps the check names that branch protection requires', () => {
    // Renaming one of these needs a ruleset change (record 0012).
    expect(jobField('build', 'name')).toBe('Build');
    expect(jobField('test-gate', 'name')).toBe("'Test gate'");
    expect(jobField('test-cross-platform', 'name')).toBe(
      "'Cross-Platform Tests (Credential File Permissions)'"
    );
    expect(jobField('test-cross-platform-macos-arm', 'name')).toBe(
      "'Cross-Platform Tests (Credential File Permissions) (macos-latest)'"
    );
    expect(jobField('test-cross-platform-macos-intel', 'name')).toBe(
      "'Cross-Platform Tests (Credential File Permissions) (macos-15-intel)'"
    );
    expect(jobField('test-cross-platform-gate', 'name')).toBe(
      "'Cross-Platform gate'"
    );
    expect(jobField('changes', 'name')).toBe("'Detect code changes'");
    expect(jobField('guidance', 'name')).toBe("'Validate guidance'");
  });
});

/*
 * "ci-only" is how a maintainer starts the whole validation by hand (the
 * build and every test job) for a change the classifier skipped, or for
 * "main". It publishes nothing, and a dispatch from the Actions page must not
 * release by accident, so it is the default. PIPELINE.md, "Full CI by hand".
 */
describe('the test job counts the direct run', () => {
  // "Direct Tests" has continue-on-error so the log steps and the proxy run happen.
  // Without a step that fails on its outcome, a failed direct run would not fail
  // the job when the proxy run is cut down or removed.
  const gateName = 'Fail when the direct tests failed';

  test('a step after the direct run fails the job on its outcome, even when an earlier step failed', () => {
    const text = job('test');
    const direct = text.indexOf('- name: Direct Tests');
    const gate = text.indexOf(`- name: ${gateName}`);
    expect(direct).toBeGreaterThan(0);
    expect(gate).toBeGreaterThan(direct);
    const step = text.slice(gate);
    expect(step).toContain(
      "if: ${{ always() && steps.direct-tests.outcome == 'failure' }}"
    );
    expect(text).toMatch(
      /id: direct-tests\n(?:.*\n)*?\s+continue-on-error: true/
    );
  });

  bashTest('the shell of that step exits with a failure', () => {
    const run = spawnSync('bash', ['-c', stepScript('test', gateName)], {
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('Direct Tests');
  });
});

describe('pipeline.yml with the release type ci-only', () => {
  const input = WORKFLOW.slice(
    WORKFLOW.indexOf('      release-type:'),
    WORKFLOW.indexOf('      dry-run:')
  );
  const jobIds = WORKFLOW.slice(WORKFLOW.indexOf('\njobs:\n'))
    .split('\n')
    .filter((l) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l))
    .map((l) => l.trim().slice(0, -1));
  const header = (id: string) => job(id).split('    steps:')[0];

  test('offers ci-only as the first choice and as the default', () => {
    expect(input).toMatch(/options:\n\s+- ci-only\n/);
    expect(input).toContain("default: 'ci-only'");
  });

  test('keeps every release type that the release skill passes', () => {
    for (const type of ['prerelease', 'premajor', 'patch', 'minor', 'major']) {
      expect(input).toMatch(new RegExp(`\\n\\s+- ${type}\\n`));
    }
  });

  test('skips every job and step that is only for a dispatch', () => {
    const unguarded = WORKFLOW.split('\n')
      .filter((l) =>
        /^\s+if:.*github\.event_name == 'workflow_dispatch'/.test(l)
      )
      .filter((l) => !l.includes("inputs.release-type != 'ci-only'"));
    expect(unguarded).toEqual([]);
  });

  test('guards exactly the three release jobs', () => {
    const guarded = jobIds.filter((id) =>
      header(id).includes("inputs.release-type != 'ci-only'")
    );
    expect(guarded).toEqual(['npm-release', 'release', 'doc']);
  });

  test('still runs the build, the tests and the gates', () => {
    for (const id of [
      'build',
      'test',
      'test-cross-platform',
      'test-cross-platform-macos-arm',
      'test-cross-platform-macos-intel',
      'test-gate',
      'test-cross-platform-gate',
    ]) {
      expect(header(id)).not.toContain('ci-only');
    }
  });

  test('never hands ci-only to the version bump (it is not a release kind)', () => {
    const readers = job('build')
      .split(/\n(?=      - )/)
      .filter((s) => s.includes('inputs.release-type'));
    expect(readers.length).toBeGreaterThan(0);
    for (const step of readers) {
      expect(step).toContain("inputs.release-type != 'ci-only'");
    }
  });
});

/** The entries of `paths-ignore` under the push trigger (comments left out). */
function pushIgnored(): string[] {
  const on = WORKFLOW.slice(
    WORKFLOW.indexOf('\non:'),
    WORKFLOW.indexOf('\njobs:')
  );
  const push = on.slice(
    on.indexOf('  push:'),
    on.indexOf('  workflow_dispatch:')
  );
  return push
    .slice(push.indexOf('paths-ignore:'))
    .split('\n')
    .map((l) => l.match(/^\s+- '(.+)'\s*$/)?.[1])
    .filter((p): p is string => Boolean(p));
}

/**
 * Whether a `paths-ignore` pattern covers a file, with the wildcards
 * pipeline.yml uses: `*` stays inside a folder, `**` crosses folders.
 */
function ignoredOnPush(file: string): boolean {
  const wildcards: Record<string, string> = {
    '**/': '(?:.*/)?',
    '**': '.*',
    '*': '[^/]*',
  };
  return pushIgnored().some((pattern) => {
    const source = pattern
      .split(/(\*\*\/|\*\*|\*)/)
      .map(
        (part) => wildcards[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      )
      .join('');
    return new RegExp(`^${source}$`).test(file);
  });
}

describe('the push trigger of pipeline.yml', () => {
  // What an update of the Issue Concierge changes: the pin, the files of its
  // own folder, the compiled lock data, scripts, workflow sources and locks.
  const CONCIERGE_FILES = [
    '.github/issue-concierge.yml',
    '.github/issue-concierge/related-repos.md',
    '.github/aw/actions-lock.json',
    '.github/scripts/commands.mjs',
    '.github/workflows/commands.yml',
    '.github/workflows/plan-worker.md',
    '.github/workflows/plan-worker.lock.yml',
  ];

  test('does not start the pipeline for a push of the Issue Concierge files alone', () => {
    expect(CONCIERGE_FILES.filter((f) => !ignoredOnPush(f))).toEqual([]);
  });

  // The rest of what the classifier calls non-code: the Markdown files of the
  // root (the agent entry points among them), the licence, the decision
  // records, skills, Claude Code rules, instruction files, issue and pull
  // request templates, the Record Keeper's pin and kit, and the repository
  // settings.
  const OTHER_NON_CODE_FILES = [
    'AGENTS.md',
    'CLAUDE.md',
    'CHANGELOG.md',
    'BUILD-ENV.md',
    'MIGRATION.md',
    'RECORD_REPLAY.md',
    'SECURITY.md',
    'LICENSE',
    'decisions/core/0005-releases-are-started-by-a-maintainer-through-the-pipeline.md',
    '.claude/skills/release-the-lib/SKILL.md',
    '.claude/rules/tests.instructions.md',
    '.github/ISSUE_TEMPLATE/issue-report.md',
    '.github/PULL_REQUEST_TEMPLATE/skill.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/pull_request_template.md',
    '.github/instructions/tests.instructions.md',
    '.github/record-keeper.yml',
    '.github/record-keeper/record-keeper.mjs',
    '.github/record-keeper/settings.yml',
    '.github/CODEOWNERS',
    '.github/dependabot.yml',
    '.github/copilot-instructions.md',
  ];

  test('does not start the pipeline for a push of the other non-code files alone', () => {
    expect(OTHER_NON_CODE_FILES.filter((f) => !ignoredOnPush(f))).toEqual([]);
  });

  test('keeps the earlier entries: documentation and the pipeline itself', () => {
    const earlier = [
      'README.md',
      'PIPELINE.md',
      'CONTRIBUTE.md',
      'CODE_OF_CONDUCT.md',
      'docs/guide/page.md',
      '.github/workflows/pipeline.yml',
      '.github/workflows/doc.yml',
    ];
    expect(earlier.filter((f) => !ignoredOnPush(f))).toEqual([]);
  });

  test('still starts it for code, the classifier and files in a deeper folder', () => {
    const mustRun = [
      'package.json',
      'package-lock.json',
      'src/index.ts',
      '.github/scripts/classify-changes.sh',
      '.github/workflows/nested/commands.yml',
      '.github/scripts/nested/commands.mjs',
      // `*.md` stays in the root folder, as the classifier's does
      'src/api/notes.md',
      'tsconfig.json',
      'jest.config.js',
      // src/test/golden/** -text decides how golden files are checked out
      '.gitattributes',
      // look-alikes of the rules folder and of the kit's pin
      '.claude/rules.json',
      '.github/record-keeper.mjs',
    ];
    expect(mustRun.filter(ignoredOnPush)).toEqual([]);
  });

  // The pull request judged these files as not code and skipped its long
  // tests; the push may only skip what that judgement allows, or it hides
  // work. A guidance file is allowed: its pull request ran `Validate guidance`.
  // The `**/` patterns match in any folder, so the classifier (root files
  // only) does not speak for them.
  function classify(files: string[]): string[] {
    const run = spawnSync('bash', [CLASSIFIER], {
      input: files.map((f) => `${f}\n`).join(''),
      encoding: 'utf8',
    });
    return run.stdout.trim().split('\n');
  }

  bashTest('ignores only what the classifier calls not code', () => {
    const patterns = pushIgnored().filter((p) => !p.startsWith('**/'));
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns) {
      const sample = pattern
        .replace('**', 'deeper/example')
        .replace('*', 'example');
      expect({ sample, answer: classify([sample])[0] }).toEqual({
        sample,
        answer: 'code=false',
      });
    }
  });

  bashTest('calls every file named above that it ignores not code', () => {
    for (const file of [...CONCIERGE_FILES, ...OTHER_NON_CODE_FILES]) {
      expect({ file, answer: classify([file])[0] }).toEqual({
        file,
        answer: 'code=false',
      });
    }
  });
});

describe('the "Detect code changes" job', () => {
  test('uses the classifier script and no inline allowlist', () => {
    const script = stepScript('changes', 'Classify changed files');
    expect(script).toContain('bash .github/scripts/classify-changes.sh');
    expect(script).not.toContain('safe=');
    expect(script).not.toMatch(/grep -E/);
  });

  test('asks the files API for both names of a renamed file', () => {
    expect(stepScript('changes', 'Classify changed files')).toContain(
      '.filename, (.previous_filename // empty)'
    );
  });

  test('takes the classifier from the base commit, with least privilege', () => {
    const block = job('changes');
    expect(block).toContain('ref: ${{ github.event.pull_request.base.sha }}');
    expect(block).toContain(
      'sparse-checkout: .github/scripts/classify-changes.sh'
    );
    expect(block).toContain('persist-credentials: false');
    expect(block).toMatch(
      /permissions:\n {6}contents: read\n {6}pull-requests: read\n/
    );
    expect(block).toContain('code: ${{ steps.classify.outputs.code }}');
    expect(block).toContain('guidance: ${{ steps.classify.outputs.guidance }}');
  });

  describe('classify step', () => {
    const script = stepScript('changes', 'Classify changed files');

    function run(options: {
      event: string;
      files?: string[];
      ghFails?: boolean;
      withClassifier?: boolean;
      classifierBody?: string;
    }): Record<string, string> {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classify-step-'));
      try {
        fs.mkdirSync(path.join(dir, 'bin'));
        fs.writeFileSync(
          path.join(dir, 'bin', 'gh'),
          '#!/usr/bin/env bash\n[ -z "${GH_FAKE_FAIL:-}" ] || exit 1\nprintf "%s\\n" "${GH_FAKE_FILES}"\n',
          { mode: 0o755 }
        );
        if (options.withClassifier !== false) {
          fs.mkdirSync(path.join(dir, '.github/scripts'), { recursive: true });
          if (options.classifierBody !== undefined) {
            fs.writeFileSync(
              path.join(dir, '.github/scripts/classify-changes.sh'),
              options.classifierBody
            );
          } else {
            fs.copyFileSync(
              CLASSIFIER,
              path.join(dir, '.github/scripts/classify-changes.sh')
            );
          }
        }
        const output = path.join(dir, 'output');
        fs.writeFileSync(output, '');
        const result = spawnSync('bash', ['-e', '-c', script], {
          cwd: dir,
          encoding: 'utf8',
          env: {
            PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
            GITHUB_OUTPUT: output,
            GH_TOKEN: 'x',
            EVENT: options.event,
            PR: '1',
            REPO: 'o/r',
            GH_FAKE_FILES: (options.files ?? []).join('\n'),
            ...(options.ghFails ? { GH_FAKE_FAIL: '1' } : {}),
          },
        });
        expect(result.status).toBe(0);
        return Object.fromEntries(
          fs
            .readFileSync(output, 'utf8')
            .split('\n')
            .filter((l) => l !== '')
            .map((l) => l.split('='))
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    bashTest('passes the classifier result on for a pull request', () => {
      expect(
        run({ event: 'pull_request', files: ['decisions/0014-x.md'] })
      ).toEqual({ code: 'false', guidance: 'true' });
      expect(
        run({ event: 'pull_request', files: ['src/a.ts', 'AGENTS.md'] })
      ).toEqual({ code: 'true', guidance: 'true' });
    });

    bashTest('counts every event that is not a pull request as code', () => {
      for (const event of ['push', 'workflow_dispatch', 'release']) {
        expect(run({ event, files: ['decisions/0014-x.md'] })).toEqual({
          code: 'true',
          guidance: 'false',
        });
      }
    });

    bashTest('counts an API error as code', () => {
      expect(run({ event: 'pull_request', ghFails: true })).toEqual({
        code: 'true',
        guidance: 'false',
      });
    });

    bashTest('counts a missing classifier as code', () => {
      // The pull request that adds the script runs against a base without it.
      expect(
        run({
          event: 'pull_request',
          files: ['decisions/0014-x.md'],
          withClassifier: false,
        })
      ).toEqual({ code: 'true', guidance: 'false' });
    });

    bashTest('counts a failing classifier as code', () => {
      expect(
        run({
          event: 'pull_request',
          files: ['decisions/0014-x.md'],
          classifierBody: '#!/usr/bin/env bash\necho code=false\nexit 3\n',
        })
      ).toEqual({ code: 'true', guidance: 'false' });
    });
  });
});

describe('the "Validate guidance" job', () => {
  const block = job('guidance');
  const listed = (
    block.match(/^\s+src\/[A-Za-z0-9_./-]+\.test\.ts\s*\\?$/gm) ?? []
  )
    .map((l) => l.replace(/[\s\\]/g, ''))
    .sort();

  test('runs when the classifier asks for it, and only on that', () => {
    expect(jobField('guidance', 'needs')).toBe('[changes]');
    expect(jobField('guidance', 'if')).toBe(
      "needs.changes.outputs.guidance == 'true'"
    );
  });

  test('runs a fixed list of tests by path and builds nothing', () => {
    expect(block).toContain('npm run test:only -- --runTestsByPath');
    expect(block).not.toContain('npm run build');
    expect(listed.length).toBeGreaterThan(0);
    for (const file of listed) {
      expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
    }
  });

  test('the command continues through every path of the list, whatever its folder', () => {
    // A line without its backslash ends the command there: the tests after it would silently not run.
    // A trailing backslash on the last path would run the command into the next line.
    const lines = block.split('\n');
    const start = lines.findIndex((l) => l.includes('--runTestsByPath'));
    expect(start).toBeGreaterThan(-1);
    const command: string[] = [];
    for (let i = start; i < lines.length; i++) {
      command.push(lines[i].trim());
      if (!lines[i].trimEnd().endsWith('\\')) break;
    }
    const withoutBackslash = (line: string) => line.replace(/\s*\\$/, '');
    const inCommand = command
      .filter((l) => l.startsWith('src/'))
      .map(withoutBackslash);
    const inBlock = lines
      .map((l) => l.trim())
      .filter((l) => l.startsWith('src/'))
      .map(withoutBackslash);
    expect(inBlock.length).toBeGreaterThan(1);
    expect(inCommand.sort()).toEqual(inBlock.sort());
    expect(command[command.length - 1]).toMatch(/^src\//);
    expect(command[command.length - 1].endsWith('\\')).toBe(false);
  });

  test('lists every test that reads a guidance file', () => {
    // A test that reads records, skills, AGENTS.md, CONTRIBUTE.md, the Dependabot
    // policy files and the like validates files the code filter treats as
    // non-code: it must run in this job (record 0016). Add the test to the job, and its kind of file to
    // GUIDANCE in .github/scripts/classify-changes.sh.
    const readsGuidance =
      /(?:AGENTS|CLAUDE|CONTRIBUTE|PIPELINE|BUILD-ENV|MIGRATION|README|RECORD_REPLAY)\.md|['"`/]decisions['"`/]|\.claude\/|\.github\/instructions|dependabot(?:-auto-merge)?\.yml/;
    const readsFiles = /from 'node:fs|from 'fs'|require\('(?:node:)?fs/;
    const own = ['src/classifyChanges.test.ts', 'src/pipelineWorkflow.test.ts'];
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(ROOT, dir), {
        withFileTypes: true,
      })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (
            entry.name !== 'mock-recordings' &&
            entry.name !== 'node_modules'
          ) {
            walk(rel);
          }
        } else if (entry.name.endsWith('.test.ts') && !own.includes(rel)) {
          const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
          if (readsFiles.test(text) && readsGuidance.test(text))
            found.push(rel);
        }
      }
    };
    walk('src');
    expect(found.sort()).toEqual(listed);
  });

  test('is a dependency of Test gate, which is the required check', () => {
    expect(jobField('test-gate', 'needs')).toBe(
      '[build, changes, test, guidance]'
    );
  });
});

describe('"Test gate"', () => {
  const script = stepScript(
    'test-gate',
    'Fail if any test matrix leg or the guidance job did not succeed'
  );
  type Case = {
    build: string;
    changes: string;
    code: string;
    wanted: string;
    test: string;
    guidance: string;
  };
  const OK: Case = {
    build: 'success',
    changes: 'success',
    code: 'true',
    wanted: 'false',
    test: 'success',
    guidance: 'skipped',
  };

  function gate(c: Case): number {
    const filled = fill(script, {
      'needs.build.result': c.build,
      'needs.changes.result': c.changes,
      'needs.changes.outputs.code': c.code,
      'needs.changes.outputs.guidance': c.wanted,
      'needs.test.result': c.test,
      'needs.guidance.result': c.guidance,
    });
    const run = spawnSync('bash', ['-e', '-c', filled], { encoding: 'utf8' });
    return run.status ?? -1;
  }

  const NON_CODE: Partial<Case> = { code: 'false', test: 'skipped' };
  const WANTED: Partial<Case> = { wanted: 'true', guidance: 'success' };

  const table: [string, Partial<Case>, boolean][] = [
    ['code, nothing for guidance', {}, true],
    ['code and guidance both pass', { ...WANTED }, true],
    ['code, guidance fails', { ...WANTED, guidance: 'failure' }, false],
    [
      'code, guidance skipped although wanted',
      { ...WANTED, guidance: 'skipped' },
      false,
    ],
    ['code, tests fail', { test: 'failure' }, false],
    ['code, tests cancelled', { test: 'cancelled' }, false],
    ['code, tests skipped', { test: 'skipped' }, false],
    ['non-code, nothing for guidance', { ...NON_CODE }, true],
    ['non-code, guidance passes', { ...NON_CODE, ...WANTED }, true],
    [
      'non-code, guidance fails',
      { ...NON_CODE, ...WANTED, guidance: 'failure' },
      false,
    ],
    [
      'non-code, guidance cancelled',
      { ...NON_CODE, ...WANTED, guidance: 'cancelled' },
      false,
    ],
    [
      'non-code, guidance skipped although wanted',
      { ...NON_CODE, ...WANTED, guidance: 'skipped' },
      false,
    ],
    [
      'non-code, guidance ran although not wanted',
      { ...NON_CODE, guidance: 'success' },
      false,
    ],
    ['non-code, tests ran', { code: 'false' }, false],
    ['non-code, build fails', { ...NON_CODE, build: 'failure' }, false],
    ['non-code, build skipped', { ...NON_CODE, build: 'skipped' }, false],
    ['change detection fails', { changes: 'failure' }, false],
    ['change detection skipped', { changes: 'skipped' }, false],
    [
      'change detection fails, non-code',
      { ...NON_CODE, ...WANTED, changes: 'failure' },
      false,
    ],
  ];
  test.each(table)('%s', (_what, override, passes) => {
    if (bash.status !== 0) return;
    expect(gate({ ...OK, ...override }) === 0).toBe(passes);
  });
});

/*
 * macOS runs as two jobs of their own, one per runner label, because the
 * result of a matrix is one value for all its legs and "Cross-Platform gate"
 * has to know which macOS job passed. GitHub has at times had too few macOS
 * arm64 runners: a job that gets none is cancelled after 15 minutes in the
 * queue. The gate passes when Linux, Windows and at least one macOS job
 * passed. No job has `continue-on-error`: a macOS job that fails stays red in
 * the run, and only the gate accepts it, and only while the other one passed.
 * PIPELINE.md, "Test".
 */
describe('the cross-platform jobs', () => {
  const ARM = 'test-cross-platform-macos-arm';
  const INTEL = 'test-cross-platform-macos-intel';
  const GATE = 'test-cross-platform-gate';
  const LINUX_WINDOWS = 'test-cross-platform';
  const MACOS = [ARM, INTEL];

  /** The job without its comment lines (the comment above a job belongs to the job before it). */
  const code = (id: string) =>
    job(id)
      .split('\n')
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');

  /** The steps of a job: the name and the text of each. A comment above a step, or above the next job, is not part of the step before it. */
  function stepsOf(id: string): { name: string; text: string }[] {
    const lines = job(id).split('\n');
    const start = lines.findIndex((l) => l === '    steps:');
    if (start < 0) throw new Error(`job "${id}" has no steps`);
    const blocks: string[][] = [];
    let current: string[] | undefined;
    for (const line of lines.slice(start + 1)) {
      if (/^ {6}- /.test(line)) {
        current = [line];
        blocks.push(current);
      } else if (/^ {0,6}#/.test(line)) {
        current = undefined;
      } else if (current) {
        current.push(line);
      }
    }
    return blocks.map((b) => ({
      name: b[0].replace(/^ {6}- name: /, ''),
      text: b.join('\n').trimEnd(),
    }));
  }
  const step = (id: string, name: string) =>
    stepsOf(id).find((s) => s.name === name)?.text;

  const SHARED_STEPS = [
    'Checkout repository',
    'Use Node.js ${{ env.NODE_VERSION }}',
    'Install dependencies',
    'Credential file permission tests',
  ];

  test('Linux and Windows are a matrix of their own, and macOS is not in it', () => {
    expect(code(LINUX_WINDOWS)).toContain(
      'os: [ubuntu-latest, windows-latest]'
    );
    expect(code(LINUX_WINDOWS)).not.toMatch(/macos/);
    expect(code(LINUX_WINDOWS)).toContain('fail-fast: false');
  });

  test('the two macOS jobs run on an arm64 and on an Intel runner', () => {
    expect(jobField(ARM, 'runs-on')).toBe('macos-latest');
    expect(jobField(INTEL, 'runs-on')).toBe('macos-15-intel');
  });

  test('all three jobs wait for the same jobs and start on the same condition', () => {
    for (const id of MACOS) {
      expect(jobField(id, 'needs')).toBe(jobField(LINUX_WINDOWS, 'needs'));
      expect(jobField(id, 'if')).toBe(jobField(LINUX_WINDOWS, 'if'));
    }
    expect(jobField(LINUX_WINDOWS, 'if')).toBe(
      "needs.changes.outputs.code == 'true'"
    );
  });

  test('no cross-platform job and not the gate has continue-on-error', () => {
    for (const id of [LINUX_WINDOWS, ...MACOS, GATE]) {
      expect({ id, found: code(id).includes('continue-on-error') }).toEqual({
        id,
        found: false,
      });
    }
  });

  test('the macOS jobs run the steps of the matrix job after its Windows step, and nothing else', () => {
    expect(stepsOf(ARM).map((s) => s.name)).toEqual(SHARED_STEPS);
    expect(stepsOf(INTEL).map((s) => s.name)).toEqual(SHARED_STEPS);
    expect(stepsOf(LINUX_WINDOWS).map((s) => s.name)).toEqual([
      'Enable git long paths (Windows)',
      ...SHARED_STEPS,
    ]);
  });

  test('every shared step reads the same in the three jobs, so the tests cannot drift apart', () => {
    for (const name of SHARED_STEPS) {
      const reference = step(LINUX_WINDOWS, name);
      expect(reference).toBeDefined();
      for (const id of MACOS) {
        expect({ id, name, text: step(id, name) }).toEqual({
          id,
          name,
          text: reference,
        });
      }
    }
  });

  test('every test file the macOS jobs run exists', () => {
    for (const id of [LINUX_WINDOWS, ...MACOS]) {
      const files = (
        step(id, 'Credential file permission tests')?.match(
          /src\/[A-Za-z0-9_./-]+\.test\.ts/g
        ) ?? []
      ).sort();
      expect(files.length).toBeGreaterThan(1);
      for (const file of files) {
        expect({
          id,
          file,
          exists: fs.existsSync(path.join(ROOT, file)),
        }).toEqual({ id, file, exists: true });
      }
    }
  });

  test('the gate waits for all three jobs, and for the build and the change detection', () => {
    expect(jobField(GATE, 'needs')).toBe(
      '[build, changes, test-cross-platform, test-cross-platform-macos-arm, test-cross-platform-macos-intel]'
    );
    expect(jobField(GATE, 'if')).toBe('${{ !cancelled() }}');
  });
});

describe('"Cross-Platform gate"', () => {
  const script = stepScript(
    'test-cross-platform-gate',
    'Fail unless Linux, Windows and at least one macOS job succeeded'
  );
  // 'abandoned' is what `needs` reports for a job that got no runner within
  // the 15 minutes of the queue (the check run itself says cancelled): it was
  // seen in the run of the pull request that added this gate. 'unexpected'
  // stands for any result the gate does not know.
  const RESULTS = [
    'success',
    'failure',
    'cancelled',
    'abandoned',
    'skipped',
    'unexpected',
  ];
  // The two results of a job that never started. Only these are forgiven, and
  // only while the other macOS job passed: a 'failure' keeps the gate red.
  const NO_RUNNER = ['cancelled', 'abandoned'];
  type Case = {
    build: string;
    changes: string;
    code: string;
    linuxWindows: string;
    arm: string;
    intel: string;
  };
  const OK: Case = {
    build: 'success',
    changes: 'success',
    code: 'true',
    linuxWindows: 'success',
    arm: 'success',
    intel: 'success',
  };

  function gate(c: Case): { status: number; stdout: string } {
    const filled = fill(script, {
      'needs.build.result': c.build,
      'needs.changes.result': c.changes,
      'needs.changes.outputs.code': c.code,
      'needs.test-cross-platform.result': c.linuxWindows,
      'needs.test-cross-platform-macos-arm.result': c.arm,
      'needs.test-cross-platform-macos-intel.result': c.intel,
    });
    const run = spawnSync('bash', ['-e', '-c', filled], { encoding: 'utf8' });
    return { status: run.status ?? -1, stdout: run.stdout };
  }
  const passes = (c: Case) => gate(c).status === 0;

  // Code changed: Linux and Windows must pass, and so must at least one macOS
  // job. The other one may have got no runner (cancelled or abandoned), but
  // not have failed (a test that fails on one architecture stays red) or been
  // skipped.
  const table: [string, Partial<Case>, boolean][] = [
    ['all four pass', {}, true],
    ['arm64 passes, Intel fails', { intel: 'failure' }, false],
    ['arm64 fails, Intel passes', { arm: 'failure' }, false],
    ['arm64 is cancelled, Intel passes', { arm: 'cancelled' }, true],
    ['arm64 passes, Intel is cancelled', { intel: 'cancelled' }, true],
    [
      'arm64 got no runner (abandoned), Intel passes',
      { arm: 'abandoned' },
      true,
    ],
    [
      'arm64 passes, Intel got no runner (abandoned)',
      { intel: 'abandoned' },
      true,
    ],
    [
      'both macOS jobs got no runner',
      { arm: 'abandoned', intel: 'abandoned' },
      false,
    ],
    [
      'one macOS job got no runner, the other failed',
      { arm: 'abandoned', intel: 'failure' },
      false,
    ],
    [
      'arm64 passes, Intel has a result the gate does not know',
      { intel: 'unexpected' },
      false,
    ],
    [
      'arm64 has a result the gate does not know, Intel passes',
      { arm: 'unexpected' },
      false,
    ],
    ['both macOS jobs fail', { arm: 'failure', intel: 'failure' }, false],
    [
      'both macOS jobs are cancelled',
      { arm: 'cancelled', intel: 'cancelled' },
      false,
    ],
    [
      'one macOS job is cancelled, the other skipped',
      { arm: 'cancelled', intel: 'skipped' },
      false,
    ],
    [
      'both macOS jobs are skipped',
      { arm: 'skipped', intel: 'skipped' },
      false,
    ],
    ['arm64 passes, Intel is skipped', { intel: 'skipped' }, false],
    ['arm64 is skipped, Intel passes', { arm: 'skipped' }, false],
    ['Linux and Windows fail', { linuxWindows: 'failure' }, false],
    ['Linux and Windows are cancelled', { linuxWindows: 'cancelled' }, false],
    ['Linux and Windows are skipped', { linuxWindows: 'skipped' }, false],
    [
      'Linux and Windows fail, both macOS jobs pass',
      { linuxWindows: 'failure' },
      false,
    ],
    ['change detection fails', { changes: 'failure' }, false],
    ['change detection is skipped', { changes: 'skipped' }, false],
    // No code changed: every job is skipped on purpose, and Build passed.
    [
      'no code, every job skipped',
      {
        code: 'false',
        linuxWindows: 'skipped',
        arm: 'skipped',
        intel: 'skipped',
      },
      true,
    ],
    [
      'no code, every job skipped, Build fails',
      {
        code: 'false',
        build: 'failure',
        linuxWindows: 'skipped',
        arm: 'skipped',
        intel: 'skipped',
      },
      false,
    ],
    [
      'no code, every job skipped, Build skipped',
      {
        code: 'false',
        build: 'skipped',
        linuxWindows: 'skipped',
        arm: 'skipped',
        intel: 'skipped',
      },
      false,
    ],
    [
      'no code, but the macOS arm64 job ran',
      { code: 'false', linuxWindows: 'skipped', intel: 'skipped' },
      false,
    ],
    [
      'no code, but the macOS Intel job ran',
      { code: 'false', linuxWindows: 'skipped', arm: 'skipped' },
      false,
    ],
    [
      'no code, but Linux and Windows ran',
      { code: 'false', arm: 'skipped', intel: 'skipped' },
      false,
    ],
    [
      'an empty code result counts as no code',
      { code: '', linuxWindows: 'skipped', arm: 'skipped', intel: 'skipped' },
      true,
    ],
    [
      'an empty code result and a job that ran',
      { code: '', arm: 'skipped', intel: 'skipped' },
      false,
    ],
  ];
  bashTest.each(table)('%s', (_what, override, expected) => {
    expect(passes({ ...OK, ...override })).toBe(expected);
  });

  bashTest(
    'with code changed, passes exactly when Linux and Windows passed, one macOS job passed and the other passed or got no runner',
    () => {
      const wrong: string[] = [];
      for (const linuxWindows of RESULTS) {
        for (const arm of RESULTS) {
          for (const intel of RESULTS) {
            const expected =
              linuxWindows === 'success' &&
              ((arm === 'success' &&
                (intel === 'success' || NO_RUNNER.includes(intel))) ||
                (intel === 'success' &&
                  (arm === 'success' || NO_RUNNER.includes(arm))));
            const c = { ...OK, linuxWindows, arm, intel };
            if (passes(c) !== expected) {
              wrong.push(
                `${linuxWindows}/${arm}/${intel} expected ${expected}`
              );
            }
          }
        }
      }
      expect(wrong).toEqual([]);
    }
  );

  bashTest(
    'with no code changed, passes only when Build passed and every job was skipped',
    () => {
      const wrong: string[] = [];
      const check = (build: string, jobs: string[]) => {
        const [linuxWindows, arm, intel] = jobs;
        const expected =
          build === 'success' && jobs.every((r) => r === 'skipped');
        const c = { ...OK, code: 'false', build, linuxWindows, arm, intel };
        if (passes(c) !== expected) {
          wrong.push(`${build}/${jobs.join('/')} expected ${expected}`);
        }
      };
      // every result of the three jobs, with Build green
      for (const linuxWindows of RESULTS) {
        for (const arm of RESULTS) {
          for (const intel of RESULTS) {
            check('success', [linuxWindows, arm, intel]);
          }
        }
      }
      // every result of Build, with every job skipped
      for (const build of RESULTS) {
        check(build, ['skipped', 'skipped', 'skipped']);
      }
      expect(wrong).toEqual([]);
    }
  );

  bashTest('never passes when change detection did not succeed', () => {
    for (const changes of RESULTS.filter((r) => r !== 'success')) {
      for (const code of ['true', 'false']) {
        const c = { ...OK, changes, code };
        expect({ changes, code, passes: passes(c) }).toEqual({
          changes,
          code,
          passes: false,
        });
      }
    }
  });

  bashTest(
    'says which macOS job got no runner and why the gate still passes',
    () => {
      const intelNoRunner = gate({ ...OK, intel: 'abandoned' });
      expect(intelNoRunner.status).toBe(0);
      expect(intelNoRunner.stdout).toContain('::warning::');
      expect(intelNoRunner.stdout).toMatch(
        /Intel job got no runner \(result 'abandoned'\)/
      );
      expect(intelNoRunner.stdout).toContain('arm64 job passed');

      const armCancelled = gate({ ...OK, arm: 'cancelled' });
      expect(armCancelled.status).toBe(0);
      expect(armCancelled.stdout).toMatch(
        /arm64 job got no runner \(result 'cancelled'\)/
      );
      expect(armCancelled.stdout).toContain('Intel job passed');
    }
  );

  bashTest('says nothing of a warning when every job passed', () => {
    const green = gate(OK);
    expect(green.status).toBe(0);
    expect(green.stdout).not.toContain('::warning::');
    expect(green.stdout).toContain('both macOS jobs (arm64, Intel) passed');
  });

  bashTest(
    'a failed macOS job keeps the gate red, also while the other one passed',
    () => {
      for (const [arm, intel] of [
        ['success', 'failure'],
        ['failure', 'success'],
      ]) {
        const red = gate({ ...OK, arm, intel });
        expect({ arm, intel, status: red.status }).toEqual({
          arm,
          intel,
          status: 1,
        });
        expect(red.stdout).toContain('::error::');
        expect(red.stdout).toContain('a failure or a skip keeps the gate red');
        expect(red.stdout).not.toContain('::warning::');
        expect(red.stdout).toContain(`macos-arm64='${arm}'`);
        expect(red.stdout).toContain(`macos-intel='${intel}'`);
      }
    }
  );

  bashTest('names both macOS results in the error when neither passed', () => {
    const red = gate({ ...OK, arm: 'cancelled', intel: 'failure' });
    expect(red.status).toBe(1);
    expect(red.stdout).toContain('::error::');
    expect(red.stdout).toContain("macos-arm64='cancelled'");
    expect(red.stdout).toContain("macos-intel='failure'");
  });

  bashTest(
    'prints every result on its first line, whatever the outcome',
    () => {
      const first = gate({
        ...OK,
        arm: 'cancelled',
        intel: 'success',
      }).stdout.split('\n')[0];
      expect(first).toBe(
        'build=success changes=success code=true linux-windows=success macos-arm64=cancelled macos-intel=success'
      );
    }
  );
});

/*
 * GitHub skips a job when a job of its chain of `needs` failed, even when the
 * jobs between them continue (docs: "jobs.<job_id>.needs"). A macOS job that
 * failed while the gate accepted it would therefore skip the release, which
 * is a half-done release when the package is already on npm. The three release
 * jobs decide by the results of the jobs they need, and not by the implicit
 * `success()`.
 */
describe('the release jobs after the cross-platform gate', () => {
  const RELEASE_JOBS = ['npm-release', 'release', 'doc'];
  const needsOf = (id: string) =>
    (jobField(id, 'needs') ?? '')
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);

  test('npm-release needs the gate, and none of the cross-platform jobs directly', () => {
    expect(needsOf('npm-release')).toEqual([
      'build',
      'test',
      'test-cross-platform-gate',
    ]);
    for (const id of RELEASE_JOBS) {
      expect(
        needsOf(id).filter(
          (n) =>
            n.startsWith('test-cross-platform') &&
            n !== 'test-cross-platform-gate'
        )
      ).toEqual([]);
    }
  });

  test('each release job checks the result of every job it needs, behind !cancelled()', () => {
    for (const id of RELEASE_JOBS) {
      const condition = jobField(id, 'if') ?? '';
      expect(condition).toMatch(/^\$\{\{ !cancelled\(\) && /);
      for (const need of needsOf(id)) {
        expect({
          id,
          need,
          checked: condition.includes(`needs.${need}.result == 'success'`),
        }).toEqual({ id, need, checked: true });
      }
      // a status function other than !cancelled() would look at every job of the chain
      expect(condition).not.toMatch(/success\(\)|failure\(\)|always\(\)/);
    }
  });

  /** Evaluates the `if` of a job the way GitHub does for these operators. */
  function runs(
    id: string,
    facts: {
      cancelled?: boolean;
      event?: string;
      ref?: string;
      releaseType?: string;
      dryRun?: boolean;
      needs: Record<string, string>;
    }
  ): boolean {
    const expression = (jobField(id, 'if') ?? '')
      .replace(/^\$\{\{\s*|\s*\}\}$/g, '')
      .replace(/inputs\.([a-z]+(?:-[a-z]+)*)/g, "inputs['$1']")
      .replace(/needs\.([a-z-]+)\.result/g, "needs['$1'].result");
    return vm.runInNewContext(expression, {
      cancelled: () => facts.cancelled ?? false,
      github: {
        event_name: facts.event ?? 'workflow_dispatch',
        ref: facts.ref ?? 'refs/heads/main',
      },
      inputs: {
        'release-type': facts.releaseType ?? 'patch',
        'dry-run': facts.dryRun ?? false,
      },
      needs: Object.fromEntries(
        Object.entries(facts.needs).map(([k, v]) => [k, { result: v }])
      ),
    }) as boolean;
  }
  const green = (id: string) =>
    Object.fromEntries(needsOf(id).map((n) => [n, 'success']));

  test('a release run on main with every needed job green starts each of them', () => {
    for (const id of RELEASE_JOBS) {
      expect({ id, runs: runs(id, { needs: green(id) }) }).toEqual({
        id,
        runs: true,
      });
    }
  });

  test('a needed job that did not succeed stops the job, whatever else is green', () => {
    for (const id of RELEASE_JOBS) {
      for (const need of needsOf(id)) {
        for (const result of ['failure', 'cancelled', 'skipped']) {
          const needs = { ...green(id), [need]: result };
          expect({ id, need, result, runs: runs(id, { needs }) }).toEqual({
            id,
            need,
            result,
            runs: false,
          });
        }
      }
    }
  });

  test('a cancelled run, another branch, another event and ci-only start no release job', () => {
    for (const id of RELEASE_JOBS) {
      const needs = green(id);
      const refused = [
        runs(id, { needs, cancelled: true }),
        runs(id, { needs, ref: 'refs/heads/other' }),
        runs(id, { needs, event: 'push' }),
        runs(id, { needs, releaseType: 'ci-only' }),
      ];
      expect({ id, refused }).toEqual({
        id,
        refused: [false, false, false, false],
      });
    }
  });

  test('doc does not run for a dry run, and npm-release and release do', () => {
    expect(runs('doc', { needs: green('doc'), dryRun: true })).toBe(false);
    expect(
      runs('npm-release', { needs: green('npm-release'), dryRun: true })
    ).toBe(true);
    expect(runs('release', { needs: green('release'), dryRun: true })).toBe(
      true
    );
  });
});

/*
 * The release publishes to npm first and the "Release" job pushes the version
 * commit afterwards. A push to the branch while the tests ran makes that push
 * fail with the package already published (npm refuses a second publish of the
 * version), so the first step of "npm-release" stops the run while nothing is
 * published yet. PIPELINE.md, "Release Model".
 */
describe('the "npm-release" job', () => {
  const GUARD = 'Refuse to publish when the branch has moved';
  const DISPATCHED = '1111111111111111111111111111111111111111';
  const MOVED = '2222222222222222222222222222222222222222';

  /** The names (or actions) of the steps of a job, in order. */
  function stepNames(id: string): string[] {
    return job(id)
      .split('\n')
      .filter((l) => /^ {6}- (name|uses): /.test(l))
      .map((l) => l.replace(/^ {6}- (name|uses): /, ''));
  }

  /** Runs the shell of the guard step with a stand-in for the `gh` CLI. */
  function runGuard(options: { branchAt?: string; apiFails?: boolean }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-guard-'));
    const calls = path.join(dir, 'calls.txt');
    const stub = options.apiFails
      ? `#!/bin/sh\necho "$@" >> "${calls}"\necho 'gh: HTTP 502' >&2\nexit 1\n`
      : `#!/bin/sh\necho "$@" >> "${calls}"\necho "${options.branchAt}"\n`;
    fs.writeFileSync(path.join(dir, 'gh'), stub, { mode: 0o755 });
    const result = spawnSync('bash', ['-c', stepScript('npm-release', GUARD)], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'owner/repo',
        DISPATCHED_SHA: DISPATCHED,
        DISPATCHED_REF: 'refs/heads/main',
      },
    });
    const asked = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
    fs.rmSync(dir, { recursive: true, force: true });
    return { ...result, asked };
  }

  test('asks whether the branch has moved, as its first step and before it publishes', () => {
    const names = stepNames('npm-release');
    expect(names[0]).toBe(GUARD);
    expect(names).toContain('Publish package');
    expect(names.indexOf(GUARD)).toBeLessThan(names.indexOf('Publish package'));
  });

  bashTest(
    'lets the release go on when the branch is where it was dispatched from',
    () => {
      const result = runGuard({ branchAt: DISPATCHED });
      expect(result.status).toBe(0);
      expect(result.asked).toContain('repos/owner/repo/git/ref/heads/main');
    }
  );

  bashTest(
    'stops the release when the branch has moved, and says nothing was published',
    () => {
      const result = runGuard({ branchAt: MOVED });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('::error::');
      expect(result.stdout).toContain(MOVED);
      expect(result.stdout).toContain(DISPATCHED);
      expect(result.stdout).toContain('Nothing was published');
    }
  );

  bashTest(
    'stops the release when the branch cannot be read (it fails closed)',
    () => {
      const result = runGuard({ apiFails: true });
      expect(result.status).not.toBe(0);
    }
  );
});

/*
 * The publish job has no checkout: it publishes the content of build.zip. From
 * 1.0.1-1 to 5.0.0-92 the package had no LICENSE, README or CHANGELOG because
 * the zip line did not hold them. PIPELINE.md, "npm-release".
 */
describe('what the published package holds', () => {
  const CHECK = 'Refuse to publish a package without its documents and notices';
  const DOCUMENTS = [
    'LICENSE',
    'README.md',
    'CHANGELOG.md',
    'THIRD-PARTY-NOTICES.txt',
  ];

  test('everything that package.json publishes is in the zip line of the Build job', () => {
    const line = job('build')
      .split('\n')
      .find((l) => l.includes('zip -r build.zip'))!;
    const zipped = line.split('zip -r build.zip')[1].trim().split(/\s+/);
    const published: string[] = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
    ).files;
    expect(published).toEqual(expect.arrayContaining(DOCUMENTS));
    expect(zipped).toEqual(expect.arrayContaining(published));
  });

  test('the publish job checks for the documents before it publishes, on a release only', () => {
    const text = job('npm-release');
    expect(text.indexOf(`- name: ${CHECK}`)).toBeGreaterThan(0);
    expect(text.indexOf(`- name: ${CHECK}`)).toBeLessThan(
      text.indexOf('- name: Publish package')
    );
    // A pull request build never runs it.
    expect(jobField('npm-release', 'if')).toContain(
      "github.event_name == 'workflow_dispatch'"
    );
  });

  /** Runs the check in a folder that holds these files of a package. */
  function runCheck(files: Record<string, string>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-files-'));
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'x', version: '1.0.0', files: DOCUMENTS })
    );
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content);
    }
    const result = spawnSync('bash', ['-c', stepScript('npm-release', CHECK)], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env },
    });
    fs.rmSync(dir, { recursive: true, force: true });
    return result;
  }

  const all = Object.fromEntries(DOCUMENTS.map((name) => [name, 'text']));

  bashTest('lets a package with all the documents through', () => {
    expect(runCheck(all).status).toBe(0);
  });

  bashTest.each(DOCUMENTS)('stops a release without %s', (name) => {
    const rest = { ...all };
    delete rest[name];
    // npm packs a LICENSE and a README whether package.json names them or not,
    // so only the missing file can be missing.
    const result = runCheck(rest);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`without: ${name}.`);
    expect(result.stdout).toContain('Nothing was published');
  });

  bashTest('stops a release with an empty document', () => {
    expect(runCheck({ ...all, LICENSE: '' }).status).toBe(1);
  });
});

/*
 * The audit in the Build job only checks. `npm audit fix` rewrote the
 * lockfile inside the build, the artifact carried it, and the Release job
 * committed it to main, so the locked version of a dependency changed from
 * release to release. PIPELINE.md, "Build".
 */
describe('the "Security Audit" of the "build" job', () => {
  test('checks at the critical level and never fixes', () => {
    // the comment above the step names the command; only a run line counts
    expect(WORKFLOW).not.toMatch(/^\s*run:.*npm audit fix/m);
    expect(stepScriptLine('build', 'Security Audit')).toBe(
      'npm audit --audit-level critical'
    );
  });

  /** The `run:` line of a one-line step. */
  function stepScriptLine(id: string, stepName: string): string {
    const lines = job(id).split('\n');
    const at = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
    if (at < 0) throw new Error(`job "${id}" has no step "${stepName}"`);
    return lines[at + 1].replace(/^\s*run:\s*/, '').trim();
  }
});

/*
 * The proxy run of the "test" job is the named set of proxy tests, not the
 * whole suite a second time through the squid service container. Decision
 * 0017 and PIPELINE.md, "Test". The set itself is pinned by the guard in
 * src/api/BaseApi.proxy.test.ts.
 */
describe('the "Proxy Tests" step of the "test" job', () => {
  /** The text of one step: from its name to the next step. */
  function stepBlock(id: string, stepName: string): string {
    const lines = job(id).split('\n');
    const at = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
    if (at < 0) throw new Error(`job "${id}" has no step "${stepName}"`);
    const next = lines.findIndex((l, i) => i > at && /^ {6}(- |#)/.test(l));
    return lines.slice(at, next < 0 ? lines.length : next).join('\n');
  }
  const envOf = (step: string, name: string) =>
    step.match(new RegExp(`^\\s+${name}: (.*)$`, 'm'))?.[1].trim();

  test('runs the named proxy set, not the whole suite', () => {
    expect(stepScript('test', 'Proxy Tests').trim()).toBe('npm run test:proxy');
  });

  test('sends its requests through the squid service container', () => {
    expect(envOf(stepBlock('test', 'Proxy Tests'), 'HTTPS_PROXY')).toBe(
      "'http://127.0.0.1:3128'"
    );
    expect(job('test')).toContain('image: ubuntu/squid');
    expect(job('test')).toContain('- 3128:3128');
  });

  test('switches the live probe on, except for a pull request from a fork, and names the tenant it asks', () => {
    const step = stepBlock('test', 'Proxy Tests');
    // a run of a fork gets no repository variable, so it has no tenant; every
    // other run of the workflow, a push or a pull request of this repository,
    // probes and fails when the variable is missing
    expect(envOf(step, 'FRODO_PROXY_LIVE')).toBe(
      "${{ (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && '1' || '0' }}"
    );
    expect(envOf(step, 'FRODO_HOST')).toBe('${{ vars.FIDC_TENANT_URL }}');
  });

  test('keeps the direct run as the whole suite, with no proxy of its own', () => {
    const direct = stepBlock('test', 'Direct Tests');
    expect(stepScript('test', 'Direct Tests').trim()).toBe('npm run test');
    expect(direct).not.toMatch(/PROXY/);
  });

  test('still runs on every supported Node version', () => {
    expect(job('test')).toContain('node-version: [26, 24, 22]');
  });

  test('runs a script that package.json has', () => {
    const scripts = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
    ).scripts as Record<string, string>;
    expect(scripts['test:proxy']).toBeDefined();
  });
});

/*
 * A new push to a pull request, or to main, cancels the run still in progress
 * for the same ref. A release (workflow_dispatch) is never cancelled: its group
 * holds manual runs only (the event name is in the group), so a push never
 * meets it, and the group holds no run id, so a second manual run on the same
 * ref waits behind the running one instead of running beside it. The workflow
 * is read as text (the repository has no YAML parser among its dependencies);
 * the two expressions are evaluated for each event.
 */
describe('the concurrency of pipeline.yml', () => {
  /** The keys of the workflow's own `concurrency` block, comments left out. */
  function concurrency(): Record<string, string> {
    const lines = WORKFLOW.split('\n');
    const start = lines.findIndex((l) => l === 'concurrency:');
    if (start < 0) throw new Error('pipeline.yml has no concurrency block');
    const keys: Record<string, string> = {};
    for (let i = start + 1; i < lines.length; i++) {
      if (lines[i].trim().startsWith('#')) continue;
      const m = lines[i].match(/^ {2}([a-z-]+):[ \t]*(.*)$/);
      if (!m) break;
      keys[m[1]] = m[2].trim();
    }
    return keys;
  }

  /** Fills the `${{ ... }}` expressions of a value for one event. */
  function evaluate(
    value: string,
    event: { event_name: string; ref: string; run_id: string }
  ): string {
    return value.replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr: string) =>
      String(vm.runInNewContext(expr, { github: event }))
    );
  }

  const pr = (n: number) => ({
    event_name: 'pull_request',
    ref: `refs/pull/${n}/merge`,
    run_id: `${1000 + n}`,
  });
  const push = (runId: number) => ({
    event_name: 'push',
    ref: 'refs/heads/main',
    run_id: `${runId}`,
  });
  const dispatch = (runId: number) => ({
    event_name: 'workflow_dispatch',
    ref: 'refs/heads/main',
    run_id: `${runId}`,
  });
  const group = (event: ReturnType<typeof pr>) =>
    evaluate(concurrency().group, event);
  const cancels = (event: ReturnType<typeof pr>) =>
    evaluate(concurrency()['cancel-in-progress'], event);

  test('is a block of the workflow itself with exactly the two keys', () => {
    expect(Object.keys(concurrency()).sort()).toEqual([
      'cancel-in-progress',
      'group',
    ]);
  });

  test('a pull request has one group, and a newer run of it cancels the older', () => {
    expect(group(pr(7))).toBe(group({ ...pr(7), run_id: '99' }));
    expect(group(pr(7))).not.toBe(group(pr(8)));
    expect(cancels(pr(7))).toBe('true');
  });

  test('main has one group, and a newer push cancels the older one', () => {
    expect(group(push(1))).toBe(group(push(2)));
    expect(cancels(push(1))).toBe('true');
  });

  test('a release run is never cancelled', () => {
    expect(cancels(dispatch(1))).toBe('false');
  });

  test('two manual runs on one branch share a group, so the second waits and never runs beside the first', () => {
    expect(group(dispatch(1))).toBe(group(dispatch(2)));
    // another branch has its own group
    expect(group(dispatch(1))).not.toBe(
      group({ ...dispatch(1), ref: 'refs/heads/other' })
    );
    // no run id in any group: it would put every run in a group of its own
    for (const event of [pr(1), push(4711), dispatch(4711)]) {
      expect(group(event)).not.toContain('4711');
      expect(group(event)).not.toContain(event.run_id);
    }
  });

  test('a push and a manual run on the same branch never share a group, so a push cannot cancel a release', () => {
    expect(push(5).ref).toBe(dispatch(5).ref);
    expect(group(push(5))).not.toBe(group(dispatch(5)));
  });

  test('the groups of the three events never meet', () => {
    const groups = [group(pr(1)), group(push(3)), group(dispatch(3))];
    expect(new Set(groups).size).toBe(3);
  });
});

/*
 * The pull request of the lockfile refresh (lockfile-refresh.yml) brings
 * dependency versions that nobody has looked at yet, and CI runs them. Its run
 * gets what a Dependabot pull request gets: no secret and a token that only
 * reads. A secret that a job refers to is sent to its runner whatever the
 * condition of a step, so no job of a pull request refers to one at all.
 * PIPELINE.md, "Lockfile refresh".
 */
describe('the jobs that run for a pull request', () => {
  const ids = WORKFLOW.slice(WORKFLOW.indexOf('\njobs:\n'))
    .split('\n')
    .filter((l) => /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l))
    .map((l) => l.trim().slice(0, -1));
  const forPullRequests = ids.filter(
    (id) =>
      !(jobField(id, 'if') ?? '').includes(
        "github.event_name == 'workflow_dispatch'"
      )
  );
  /** A job without its comment lines: what GitHub reads. */
  const code = (id: string) =>
    job(id)
      .split('\n')
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n');

  test('are the checks and no release job', () => {
    expect(forPullRequests).toEqual([
      'changes',
      'guidance',
      'build',
      'test',
      'test-gate',
      'test-cross-platform',
      'test-cross-platform-macos-arm',
      'test-cross-platform-macos-intel',
      'test-cross-platform-gate',
    ]);
  });

  test('refer to no secret', () => {
    expect(
      forPullRequests.filter((id) => /\bsecrets\s*[.[]/.test(code(id)))
    ).toEqual([]);
  });

  test('run npm only with a token that reads', () => {
    const npmJobs = forPullRequests.filter((id) =>
      /\bnpm (ci|i|run|test)\b|\bnpx /.test(code(id))
    );
    expect(npmJobs.length).toBeGreaterThan(4);
    const readsOnly = (id: string) =>
      /\n {4}permissions:\n {6}contents: read\n(?! {6})/.test(code(id));
    expect(npmJobs.filter((id) => !readsOnly(id))).toEqual([]);
  });
});
