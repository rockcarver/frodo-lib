import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
  updateArguments: (lock: Lock, held: string[], cut: string) => string[];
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
