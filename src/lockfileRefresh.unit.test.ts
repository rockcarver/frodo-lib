import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { jest } from '@jest/globals';

/*
 * scripts/lockfile-refresh.mjs moves package-lock.json within the declared
 * ranges (workflow "Lockfile refresh"). This test runs its parts with made up
 * lockfiles and a made up registry. The two things that must hold: no version
 * that is younger than 7 days gets into the proposal, and a version that came
 * to main within those days is not moved back.
 */

type Lock = {
  packages: Record<string, { version?: string; name?: string; link?: boolean }>;
};
type Locked = { name: string; real: string; version: string };
type Change = { name: string; from: string[]; to: string[]; down: boolean };
type Script = {
  lockedPackages: (lock: Lock) => Locked[];
  newIn: (lock: Lock, earlier: Lock) => Locked[];
  updateArguments: (
    lock: Lock,
    held: string[],
    cut: string,
    exempt?: string[]
  ) => string[];
  refresh: (
    lock: Lock,
    fresh: Locked[],
    cut: string,
    update: (args: string[]) => Lock,
    fetchImpl: unknown
  ) => Promise<{ held: string[]; refreshed: Lock }>;
  compareVersions: (a: string, b: string) => number;
  changes: (before: Lock, after: Lock) => Change[];
  checkAges: (
    packages: Locked[],
    cut: string,
    fetchImpl: unknown
  ) => Promise<void>;
  renderBody: (list: Change[], held: string[], packageJson: object) => string;
};

const SCRIPT = path.join(process.cwd(), 'scripts/lockfile-refresh.mjs');

let script: Script;
beforeAll(async () => {
  script = (await import(pathToFileURL(SCRIPT).href)) as Script;
});

const lock = (entries: Record<string, string>): Lock => ({
  packages: {
    '': { name: 'root', version: '1.0.0' },
    ...Object.fromEntries(
      Object.entries(entries).map(([key, version]) => [
        `node_modules/${key}`,
        { version },
      ])
    ),
  },
});

const CUT = '2026-12-10T00:00:00.000Z';

describe('the packages of a lockfile', () => {
  test('are the installed ones, not the project and not a linked folder', () => {
    const found = script.lockedPackages({
      packages: {
        '': { version: '1.0.0' },
        'node_modules/a': { version: '1.0.0' },
        'node_modules/a/node_modules/@scope/b': { version: '2.0.0' },
        'node_modules/alias': { name: 'real', version: '3.0.0' },
        'node_modules/linked': { link: true },
      },
    });
    expect(found).toEqual([
      { name: 'a', real: 'a', version: '1.0.0' },
      { name: '@scope/b', real: '@scope/b', version: '2.0.0' },
      { name: 'alias', real: 'real', version: '3.0.0' },
    ]);
  });

  test('that came within the last days are those with a version that was not there', () => {
    expect(
      script
        .newIn(
          lock({ a: '1.0.1', b: '2.0.0', 'x/node_modules/b': '2.0.0' }),
          lock({ a: '1.0.0', 'x/node_modules/b': '2.0.0' })
        )
        .map((p) => p.name)
    ).toEqual(['a']);
  });

  test('that are another package under the same name are new too', () => {
    const alias = (name: string) => {
      const l = lock({});
      l.packages['node_modules/al'] = { name, version: '1.0.0' };
      return l;
    };
    expect(script.newIn(alias('b'), alias('a')).map((p) => p.real)).toEqual([
      'b',
    ]);
  });
});

describe('the npm call', () => {
  test('updates every package by name except the held ones, which the cut does not apply to', () => {
    expect(
      script.updateArguments(
        lock({
          a: '1.0.0',
          b: '1.0.0',
          'a/node_modules/b': '2.0.0',
          c: '1.0.0',
        }),
        ['b'],
        CUT
      )
    ).toEqual([
      'update',
      'a',
      'c',
      '--package-lock-only',
      '--ignore-scripts',
      `--before=${CUT}`,
      '--min-release-age-exclude=b',
    ]);
  });

  test('still does not name a held package that lost its exemption', () => {
    expect(
      script.updateArguments(
        lock({ a: '1.0.0', b: '1.0.0', c: '1.0.0' }),
        ['b', 'c'],
        CUT,
        ['c']
      )
    ).toEqual([
      'update',
      'a',
      '--package-lock-only',
      '--ignore-scripts',
      `--before=${CUT}`,
      '--min-release-age-exclude=c',
    ]);
  });

  test('is not made when there is nothing to name: npm would update everything', () => {
    expect(() =>
      script.updateArguments(lock({ a: '1.0.0' }), ['a'], CUT)
    ).toThrow('no package to update');
  });

  test('never forces', () => {
    expect(
      script.updateArguments(lock({ a: '1.0.0' }), [], CUT).join(' ')
    ).not.toMatch(/--force|audit/);
  });
});

describe('the age of what is new', () => {
  const registry = (times: Record<string, Record<string, string>>) => {
    const asked: string[] = [];
    const impl = async (url: string) => {
      asked.push(url);
      const name = url.replace('https://registry.npmjs.org/', '');
      return {
        ok: name in times,
        status: name in times ? 200 : 404,
        json: async () => ({ time: times[name] }),
      };
    };
    return { impl, asked };
  };
  const p = (name: string, version: string) => ({
    name,
    real: name,
    version,
  });

  test('passes when every version is older than the cut, asking once per package', async () => {
    const { impl, asked } = registry({
      a: { '1.0.0': '2026-11-01T00:00:00Z', '2.0.0': CUT },
    });
    await script.checkAges([p('a', '1.0.0'), p('a', '2.0.0')], CUT, impl);
    expect(asked).toHaveLength(1);
  });

  test.each([
    ['younger than the cut', { '1.0.0': '2026-12-11T00:00:00Z' }],
    ['a millisecond too young', { '1.0.0': '2026-12-10T00:00:00.001Z' }],
    ['of unknown age', {}],
  ])('fails for a version that is %s', async (_, times) => {
    const { impl } = registry({ a: times });
    await expect(
      script.checkAges([p('a', '1.0.0')], CUT, impl)
    ).rejects.toThrow('a@1.0.0');
  });

  test('fails when the registry cannot be read', async () => {
    const { impl } = registry({});
    await expect(
      script.checkAges([p('a', '1.0.0')], CUT, impl)
    ).rejects.toThrow('404');
  });
});

/*
 * npm exempts a held package from the age limit by name. Where it resolves
 * that name anew, here because `tool` moved and brought its own copy, the
 * exemption gives it the newest version of all, however young.
 */
describe('a young version of a held package', () => {
  const OLD = '2026-11-01T00:00:00Z';
  const YOUNG = '2026-12-11T00:00:00Z';
  const times: Record<string, Record<string, string>> = {
    tool: { '1.0.0': OLD, '1.1.0': OLD },
    other: { '1.0.0': OLD, '1.1.0': OLD, '1.2.0': YOUNG },
    held: {
      '1.9.0': OLD,
      '2.0.0': YOUNG,
      '2.1.0': OLD,
      '2.2.0': YOUNG,
    },
  };
  const registry = async (url: string) => {
    const name = url.replace('https://registry.npmjs.org/', '');
    return { ok: true, status: 200, json: async () => ({ time: times[name] }) };
  };
  const main = lock({
    tool: '1.0.0',
    other: '1.0.0',
    held: '2.0.0',
    'tool/node_modules/held': '1.0.0',
  });
  const fresh = [{ name: 'held', real: 'held', version: '2.0.0' }];
  const after = (held: string, nested: string, other = '1.1.0') =>
    lock({
      tool: '1.1.0',
      other,
      held,
      'tool/node_modules/held': nested,
    });

  /** npm: what it resolves depends on whether `held` is exempt. */
  const npm = (exempt: Lock, cut: Lock) => {
    const calls: string[][] = [];
    const update = (args: string[]) => {
      calls.push(args);
      return args.includes('--min-release-age-exclude=held') ? exempt : cut;
    };
    return { update, calls };
  };
  const run = (update: (args: string[]) => Lock, fetchImpl = registry) =>
    script.refresh(main, fresh, CUT, update, fetchImpl);

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('is not there: one npm call, with the exemption', async () => {
    const { update, calls } = npm(after('2.0.0', '2.1.0'), main);
    const result = await run(update);
    expect(result).toEqual({
      held: ['held'],
      refreshed: after('2.0.0', '2.1.0'),
    });
    expect(calls).toHaveLength(1);
  });

  test('takes the exemption away, and the rest is still proposed', async () => {
    const { update, calls } = npm(
      after('2.0.0', '2.2.0'),
      after('2.0.0', '2.1.0')
    );
    const result = await run(update);
    expect(result).toEqual({
      held: ['held'],
      refreshed: after('2.0.0', '2.1.0'),
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(
      calls[0].filter((a) => a !== '--min-release-age-exclude=held')
    );
  });

  test('that stays without the exemption fails the run', async () => {
    const { update, calls } = npm(
      after('2.0.0', '2.2.0'),
      after('2.0.0', '2.2.0')
    );
    await expect(run(update)).rejects.toThrow(
      'younger than 7 days, so nothing is proposed: held@2.2.0'
    );
    expect(calls).toHaveLength(2);
  });

  test('fails the run when a held version would be moved back without it', async () => {
    const { update } = npm(after('2.0.0', '2.2.0'), after('1.9.0', '2.1.0'));
    await expect(run(update)).rejects.toThrow(
      'npm would move back or drop what came within 7 days, so nothing is proposed: node_modules/held@2.0.0'
    );
  });

  test('of a package that is not held fails the run at once', async () => {
    const { update, calls } = npm(after('2.0.0', '2.1.0', '1.2.0'), main);
    await expect(run(update)).rejects.toThrow('other@1.2.0');
    expect(calls).toHaveLength(1);
  });

  test('is not guessed when the registry cannot be read', async () => {
    const { update, calls } = npm(after('2.0.0', '2.2.0'), main);
    await expect(
      run(update, async () => ({
        ok: false,
        status: 503,
        json: async () => ({}),
      }))
    ).rejects.toThrow('503');
    expect(calls).toHaveLength(1);
  });
});

/*
 * A held version is never moved back, whether npm exempts its name or not.
 */
describe('a held version', () => {
  // `tool` is there so that npm has something to update.
  const tree = (entries: Record<string, string>) =>
    lock({ tool: '1.0.0', ...entries });
  const registry = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      time: {
        '1.9.0': '2026-11-01T00:00:00Z',
        '2.1.0': '2026-11-01T00:00:00Z',
        '2.2.0': '2026-11-01T00:00:00Z',
      },
    }),
  });
  const held = (name: string, version: string) => ({
    name,
    real: 'held',
    version,
  });
  const main = tree({ held: '2.0.0', 'tool/node_modules/held': '2.1.0' });
  const fresh = [held('held', '2.0.0'), held('held', '2.1.0')];
  const run = (refreshed: Lock, before = main, versions = fresh) =>
    script.refresh(before, versions, CUT, () => refreshed, registry);
  const gone = 'npm would move back or drop what came within 7 days';

  test.each([
    [
      'moved back',
      { held: '1.9.0', 'tool/node_modules/held': '2.1.0' },
      'held',
    ],
    [
      'moved back further down',
      { held: '2.0.0', 'tool/node_modules/held': '1.9.0' },
      'tool/node_modules/held',
    ],
    ['gone', { 'tool/node_modules/held': '2.1.0' }, 'held'],
  ])(
    'fails the run when it is %s',
    async (_, entries: Record<string, string>, place: string) => {
      await expect(run(tree(entries))).rejects.toThrow(
        `${gone}, so nothing is proposed: node_modules/${place}@`
      );
    }
  );

  test('may move forward', async () => {
    const after = tree({ held: '2.2.0', 'tool/node_modules/held': '2.2.0' });
    await expect(run(after)).resolves.toEqual({
      held: ['held'],
      refreshed: after,
    });
  });

  test('fails the run when its place is given to another package', async () => {
    const after = tree({ held: '2.0.0', 'tool/node_modules/held': '2.1.0' });
    after.packages['node_modules/held'] = { name: 'other', version: '2.2.0' };
    await expect(run(after)).rejects.toThrow(gone);
  });

  test('under an alias is looked at too: npm never exempts it', async () => {
    const alias = (version: string) => {
      const l = tree({});
      l.packages['node_modules/al'] = { name: 'held', version };
      return l;
    };
    await expect(
      run(alias('1.9.0'), alias('2.0.0'), [held('al', '2.0.0')])
    ).rejects.toThrow(`${gone}, so nothing is proposed: node_modules/al@2.0.0`);
  });
});

describe('what the pull request says', () => {
  test.each([
    ['1.2.3', '1.2.4', -1],
    ['1.10.0', '1.9.0', 1],
    ['2.0.0-rc.1', '2.0.0', -1],
    ['2.0.0-rc.2', '2.0.0-rc.10', -1],
    ['1.0.0+build', '1.0.0', 0],
  ])('orders %s and %s', (a, b, sign) => {
    expect(Math.sign(script.compareVersions(a, b))).toBe(sign);
  });

  test('names each package that moved, and says when the highest version went down', () => {
    const list = script.changes(
      lock({ a: '1.0.0', b: '2.0.0', gone: '1.0.0', same: '1.0.0' }),
      lock({ a: '1.1.0', b: '1.9.0', added: '1.0.0', same: '1.0.0' })
    );
    expect(list).toEqual([
      { name: 'a', from: ['1.0.0'], to: ['1.1.0'], down: false },
      { name: 'added', from: [], to: ['1.0.0'], down: false },
      { name: 'b', from: ['2.0.0'], to: ['1.9.0'], down: true },
      { name: 'gone', from: ['1.0.0'], to: [], down: false },
    ]);
    const body = script.renderBody(list, ['held'], {
      devDependencies: { a: '^1.0.0' },
    });
    expect(body).toContain('| `a` | direct | 1.0.0 | 1.1.0 |');
    expect(body).toContain('| `added` |  | - | 1.0.0 |');
    expect(body).toContain('goes down for:** `b`');
    expect(body).toContain('newer than 7 days on `main`: `held`');
    expect(body).toContain('FRODO_CI_PAT');
    expect(body).toContain('never merged automatically');
  });
});

/*
 * The script as the workflow runs it: in a repository with a history, with an
 * `npx` and a registry that are made up.
 */
describe('a run of the script', () => {
  // The made up `npx` is a shebang script.
  const posix = process.platform === 'win32' ? test.skip : test;
  const ago = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();
  const text = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
  const entries = (held: string, nested: string, rest = '1.0.0') =>
    text(
      lock({
        tool: rest,
        other: rest,
        held,
        'tool/node_modules/held': nested,
      })
    );
  const onMain = entries('2.0.0', '1.0.0');
  const exempt = entries('2.0.0', '2.2.0', '1.1.0');
  const cutApplied = entries('2.0.0', '2.1.0', '1.1.0');

  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'lockfile-refresh-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const run = (otherPublished: string) => {
    const file = (name: string, content: string) => {
      const to = path.join(dir, name);
      mkdirSync(path.dirname(to), { recursive: true });
      writeFileSync(to, content, { mode: 0o755 });
      return to;
    };
    const env = {
      PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}`,
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    const repo = path.join(dir, 'repo');
    const git = (date: string, ...args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        env: { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      });
    file('repo/package.json', text({ name: 'root' }));
    file('repo/package-lock.json', entries('1.0.0', '1.0.0'));
    git(ago(30), 'init', '--quiet');
    git(ago(30), 'add', '.');
    git(ago(30), 'commit', '--quiet', '--message', 'a month ago');
    file('repo/package-lock.json', onMain);
    git(ago(1), 'commit', '--quiet', '--all', '--message', 'yesterday');

    file('bin/package.json', text({ type: 'commonjs' }));
    file(
      'bin/npx',
      [
        '#!/usr/bin/env node',
        "const fs = require('node:fs');",
        'const args = process.argv.slice(2);',
        "const seen = fs.readFileSync('package-lock.json', 'utf8');",
        "fs.appendFileSync(process.env.CALLS, JSON.stringify({ args, seen }) + '\\n');",
        "const exempt = args.includes('--min-release-age-exclude=held');",
        'const result = exempt ? process.env.EXEMPT : process.env.CUT_APPLIED;',
        "fs.writeFileSync('package-lock.json', result);",
      ].join('\n')
    );
    const registry = file(
      'registry.mjs',
      [
        'const times = JSON.parse(process.env.TIMES);',
        'globalThis.fetch = async (url) => ({',
        '  ok: true,',
        "  json: async () => ({ time: times[url.split('registry.npmjs.org/')[1]] }),",
        '});',
      ].join('\n')
    );
    const done = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(registry).href,
        realpathSync(SCRIPT),
        '--out',
        path.join(dir, 'out'),
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          ...env,
          CALLS: path.join(dir, 'calls'),
          EXEMPT: exempt,
          CUT_APPLIED: cutApplied,
          GITHUB_OUTPUT: path.join(dir, 'output'),
          TIMES: JSON.stringify({
            tool: { '1.1.0': ago(30) },
            other: { '1.1.0': otherPublished },
            held: { '2.1.0': ago(30), '2.2.0': ago(6) },
          }),
        },
      }
    );
    const read = (name: string) =>
      existsSync(path.join(dir, name))
        ? readFileSync(path.join(dir, name), 'utf8')
        : undefined;
    const calls = read('calls')
      .trim()
      .split('\n')
      .map((line: string) => JSON.parse(line));
    return { done, read, calls };
  };

  posix(
    'holds what is new on main, applies 7 days and starts every npm run from main',
    () => {
      const { done, read, calls } = run(ago(30));
      expect(done.stderr).not.toContain('Error');
      expect(done.status).toBe(0);
      expect(calls.map((c: { seen: string }) => c.seen)).toEqual([
        onMain,
        onMain,
      ]);
      const [first, second] = calls.map((c: { args: string[] }) => c.args);
      const cut = first.find((a: string) => a.startsWith('--before='));
      expect(first).toEqual([
        '--yes',
        expect.stringMatching(/^npm@\d/),
        'update',
        'other',
        'tool',
        '--package-lock-only',
        '--ignore-scripts',
        cut,
        '--min-release-age-exclude=held',
      ]);
      expect(second).toEqual(first.slice(0, -1));
      const age = Date.now() - Date.parse(cut!.slice('--before='.length));
      expect(Math.abs(age - 7 * 86_400_000)).toBeLessThan(120_000);
      expect(read('out/package-lock.json')).toBe(cutApplied);
      expect(read('out/body.md')).toContain('on `main`: `held`');
      expect(read('output')).toBe('changed=true\n');
    },
    90_000
  );

  posix(
    'writes nothing when a version is young',
    () => {
      const { done, read } = run(ago(6));
      expect(done.status).toBe(1);
      expect(done.stderr).toContain('other@1.1.0');
      expect(read('out/package-lock.json')).toBeUndefined();
      expect(read('output')).toBeUndefined();
    },
    90_000
  );
});
