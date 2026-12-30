import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/*
 * scripts/shipped-dependencies.mjs lists the third party packages whose code is
 * in the build, asks OSV about their versions and keeps one issue in step with
 * the answer (workflow "Shipped dependencies"). This test runs its parts with a
 * made up build, OSV and GitHub. What would be worst is a check that says
 * "clean" about a package it did not look at, or that closes the issue because
 * something failed: the refusals below are about that.
 */

type Package = { name: string; version: string };
type Finding = Package & {
  id: string;
  severity: string;
  summary: string;
  fixed: string[];
};
type Operation = {
  op: string;
  number?: number;
  title?: string;
  body?: string;
  labels?: string[];
  state?: string;
  state_reason?: string;
};
type Issue = {
  number: number;
  state: string;
  body: string;
  pull_request?: object;
};
type Script = {
  MARKER: string;
  packagePathOf: (source: string) => string | null;
  packagesOfSources: (
    sources: string[],
    folder: string,
    lock: object
  ) => Package[];
  packagesOfBuild: (root: string, folder: string, lock: object) => Package[];
  unique: (packages: Package[]) => Package[];
  cyclonedx: (
    product: Package,
    packages: Package[]
  ) => {
    bomFormat: string;
    specVersion: string;
    metadata: { component: { purl: string } };
    components: { name: string; group?: string; purl: string }[];
  };
  findAdvisories: (
    packages: Package[],
    fetchImpl: unknown
  ) => Promise<Finding[]>;
  cell: (text: unknown) => string;
  renderBody: (findings: Finding[]) => string;
  listedKeys: (body: string) => string[];
  plan: (issue: Issue | null, findings: Finding[]) => Operation[];
  issues: (
    repository: string,
    token: string,
    fetchImpl: unknown
  ) => {
    find: () => Promise<Issue | null>;
    apply: (operation: Operation) => Promise<unknown>;
  };
  readResult: (file: string) => { packages: number; findings: Finding[] };
};

const SCRIPT = path.join(process.cwd(), 'scripts/shipped-dependencies.mjs');

let script: Script;
beforeAll(async () => {
  script = (await import(pathToFileURL(SCRIPT).href)) as Script;
});

const made: string[] = [];
const makeTemp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipped-'));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const lock = {
  packages: {
    'node_modules/a': { version: '1.0.0' },
    'node_modules/@scope/b': { version: '2.0.0' },
    'node_modules/a/node_modules/@scope/b': { version: '3.0.0' },
    'node_modules/alias': { name: 'real-name', version: '4.0.0' },
  },
};

const finding = (id: string, more: Partial<Finding> = {}): Finding => ({
  id,
  name: 'a',
  version: '1.0.0',
  severity: 'MODERATE',
  summary: 'something',
  fixed: ['1.0.1'],
  ...more,
});

/** A fetch that answers each call with what `answer` returns for it. */
function fakeFetch(
  answer: (url: string, init: { method?: string; body?: string }) => unknown
) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const impl = async (
    url: string,
    init: { method?: string; body?: string } = {}
  ) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const value = answer(url, init);
    return {
      ok: value !== 500,
      status: value === 500 ? 500 : 200,
      json: async () => value,
    };
  };
  return { impl, calls };
}

describe('the list of shipped packages', () => {
  test.each([
    ['node_modules/a/lib/x.js', 'node_modules/a'],
    ['node_modules/@scope/b/x.js', 'node_modules/@scope/b'],
    [
      'node_modules/a/node_modules/@scope/b/dist/x.js',
      'node_modules/a/node_modules/@scope/b',
    ],
    ['src/ops/a.ts', null],
    ['node_modules/', null],
    ['node_modules/@scope', null],
  ])('reads the package folder of %s', (source, expected) => {
    expect(script.packagePathOf(source)).toBe(expected);
  });

  test('takes name and version from the lockfile, seen from the folder of the map', () => {
    expect(
      script.packagesOfSources(
        [
          '../src/index.ts',
          '../package.json',
          '../node_modules/a/index.js',
          '../node_modules/a/node_modules/@scope/b/index.js',
          '../node_modules/alias/index.js',
        ],
        'dist',
        lock
      )
    ).toEqual([
      { name: 'a', version: '1.0.0' },
      { name: '@scope/b', version: '3.0.0' },
      { name: 'real-name', version: '4.0.0' },
    ]);
  });

  test.each([
    ['is not in the lockfile', '../node_modules/unknown/index.js'],
    ['lies outside the folder', '../../other/node_modules/a/index.js'],
    [
      'is named like a property of every object',
      '../node_modules/constructor/x.js',
    ],
  ])('refuses a package that %s instead of leaving it out', (_, source) => {
    expect(() => script.packagesOfSources([source], 'dist', lock)).toThrow(
      'not in the lockfile'
    );
  });

  test('reads the maps of the JavaScript files of a build, not those of the declarations', () => {
    const root = makeTemp();
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(
      path.join(root, 'dist/index.mjs.map'),
      JSON.stringify({ sources: ['../node_modules/a/index.js'] })
    );
    fs.writeFileSync(
      path.join(root, 'dist/index.d.mts.map'),
      JSON.stringify({ sources: ['../node_modules/unknown/index.d.ts'] })
    );
    expect(script.packagesOfBuild(root, 'dist', lock)).toEqual([
      { name: 'a', version: '1.0.0' },
    ]);
  });

  test('refuses a build without a source map', () => {
    const root = makeTemp();
    fs.mkdirSync(path.join(root, 'dist'));
    expect(() => script.packagesOfBuild(root, 'dist', lock)).toThrow(
      'no source map'
    );
  });

  test('lists each version once, in a stable order', () => {
    const a = { name: 'a', version: '1.0.0' };
    const b = { name: 'b', version: '1.0.0' };
    expect(script.unique([b, a, { ...b }])).toEqual([a, b]);
  });

  test('is written as CycloneDX with package URLs', () => {
    const bom = script.cyclonedx({ name: '@rockcarver/x', version: '1.0.0' }, [
      { name: '@scope/b', version: '2.0.0' },
    ]);
    expect(bom.bomFormat).toBe('CycloneDX');
    expect(bom.specVersion).toBe('1.5');
    expect(bom.metadata.component.purl).toBe('pkg:npm/%40rockcarver/x@1.0.0');
    expect(bom.components).toMatchObject([
      { group: '@scope', name: 'b', purl: 'pkg:npm/%40scope/b@2.0.0' },
    ]);
  });
});

describe('the advisories', () => {
  const vulns: Record<string, object> = {
    'GHSA-1': {
      id: 'GHSA-1',
      summary: 'one',
      database_specific: { severity: 'HIGH' },
      affected: [
        {
          package: { ecosystem: 'npm', name: 'a' },
          ranges: [{ events: [{ introduced: '0' }, { fixed: '1.0.1' }] }],
        },
        {
          package: { ecosystem: 'npm', name: 'other' },
          ranges: [{ events: [{ fixed: '9.9.9' }] }],
        },
      ],
    },
    'GHSA-2': { id: 'GHSA-2', withdrawn: '2026-01-01T00:00:00Z' },
    'MAL-3': { id: 'MAL-3' },
  };
  const packages = [
    { name: 'a', version: '1.0.0' },
    { name: 'b', version: '1.0.0' },
  ];

  test('follow the pages, ask for each advisory once and leave withdrawn ones out', async () => {
    const { impl, calls } = fakeFetch((url, init) => {
      if (url.endsWith('/querybatch')) {
        const { queries } = JSON.parse(init.body!);
        return {
          results: queries.map(
            (q: { package: { name: string }; page_token?: string }) => {
              if (q.package.name === 'b') return { vulns: [{ id: 'GHSA-1' }] };
              return q.page_token
                ? { vulns: [{ id: 'MAL-3' }] }
                : {
                    vulns: [{ id: 'GHSA-1' }, { id: 'GHSA-2' }],
                    next_page_token: 'more',
                  };
            }
          ),
        };
      }
      return vulns[url.split('/').pop()!];
    });
    const found = await script.findAdvisories(packages, impl);
    expect(found.map((f) => [f.id, f.name, f.severity, f.fixed])).toEqual([
      ['GHSA-1', 'a', 'HIGH', ['1.0.1']],
      ['GHSA-1', 'b', 'HIGH', []],
      ['MAL-3', 'a', 'MALICIOUS', []],
    ]);
    expect(calls.filter((c) => c.url.endsWith('/GHSA-1'))).toHaveLength(1);
  });

  test('an answer that skips a query is an error, not "no advisory"', async () => {
    const { impl } = fakeFetch(() => ({ results: [{}] }));
    await expect(script.findAdvisories(packages, impl)).rejects.toThrow(
      'did not answer every query'
    );
  });

  test('a server error that stays is an error, not "no advisory"', async () => {
    const { impl, calls } = fakeFetch(() => 500);
    await expect(script.findAdvisories(packages, impl)).rejects.toThrow('500');
    expect(calls).toHaveLength(3);
  });
});

describe('the issue', () => {
  const one = finding('GHSA-1');
  const two = finding('GHSA-2');
  const issue = (findings: Finding[], state = 'open'): Issue => ({
    number: 7,
    state,
    body: script.renderBody(findings),
  });

  test('text of an advisory cannot mention anybody or add markup', () => {
    expect(script.cell('@someone `x` | <img>\n# y')).toBe(
      '`@someone x <img> # y`'
    );
    const body = script.renderBody([
      finding('GHSA-1', { name: '@scope/b', summary: 'ping `@team` -->' }),
    ]);
    expect(body).toContain('`@scope/b`');
    expect(body).toContain('`ping @team -->`');
    expect(script.listedKeys(body)).toEqual(['GHSA-1 @scope/b@1.0.0']);
  });

  test('is made when there is a finding and none exists', () => {
    expect(script.plan(null, [one])).toEqual([
      {
        op: 'create',
        title: 'Shipped dependencies with published advisories',
        body: script.renderBody([one]),
        labels: ['no-auto-processing'],
      },
    ]);
    expect(script.plan(null, [])).toEqual([]);
  });

  test('is left alone while the findings stay the same, also with CR LF', () => {
    expect(script.plan(issue([one]), [one])).toEqual([]);
    const edited = issue([one]);
    edited.body = edited.body.replaceAll('\n', '\r\n');
    expect(script.plan(edited, [one])).toEqual([]);
  });

  test('gets a comment for a new finding and none for a finding that went', () => {
    const added = script.plan(issue([one]), [one, two]);
    expect(added.map((o) => o.op)).toEqual(['update', 'comment']);
    expect(added[0].state).toBeUndefined();
    expect(added[1].body).toContain('GHSA-2');
    expect(added[1].body).not.toContain('GHSA-1');
    expect(script.plan(issue([one, two]), [one]).map((o) => o.op)).toEqual([
      'update',
    ]);
  });

  test('is closed when nothing is left', () => {
    const operations = script.plan(issue([one]), []);
    expect(operations.map((o) => o.op)).toEqual(['update', 'comment']);
    expect(operations[0]).toMatchObject({
      state: 'closed',
      state_reason: 'completed',
    });
  });

  test('stays closed after a person closed it, until a finding appears that it does not list', () => {
    expect(script.plan(issue([one, two], 'closed'), [one, two])).toEqual([]);
    expect(script.plan(issue([one, two], 'closed'), [one])).toEqual([
      { op: 'update', number: 7, body: script.renderBody([one]) },
    ]);
    const reopened = script.plan(issue([one], 'closed'), [one, two]);
    expect(reopened[0]).toMatchObject({ op: 'update', state: 'open' });
  });

  test('stays closed also when a person edited its body in the browser', () => {
    const edited = issue([one], 'closed');
    edited.body = `${edited.body}\nAccepted: see the discussion.`.replaceAll(
      '\n',
      '\r\n'
    );
    expect(script.listedKeys(edited.body)).toEqual(['GHSA-1 a@1.0.0']);
    expect(script.plan(edited, [one]).map((o) => o.state)).toEqual([undefined]);
  });

  test('a finding that comes back after a clean check opens it again', () => {
    const cleaned = script.plan(issue([one], 'closed'), []);
    expect(cleaned).toEqual([
      { op: 'update', number: 7, body: script.renderBody([]) },
    ]);
    expect(script.plan(issue([], 'closed'), [one])[0]).toMatchObject({
      state: 'open',
    });
    expect(script.plan(issue([], 'closed'), [])).toEqual([]);
  });

  test('is found by its first line among the issues of the workflow token', async () => {
    const body = script.renderBody([one]);
    const { impl, calls } = fakeFetch(() => [
      { number: 9, state: 'open', body: `a quote of ${script.MARKER}` },
      { number: 8, state: 'open', body, pull_request: {} },
      { number: 7, state: 'closed', body },
      { number: 3, state: 'open', body },
    ]);
    const api = script.issues('owner/repo', 'token', impl);
    expect((await api.find())?.number).toBe(3);
    expect(calls[0].url).toContain('creator=github-actions%5Bbot%5D');
    expect(calls[0].url).toContain('labels=no-auto-processing');
    await api.apply({ op: 'update', number: 3, state: 'closed' });
    await api.apply({ op: 'comment', number: 3, body: 'x' });
    await api.apply({ op: 'create', title: 't', body: 'b', labels: [] });
    expect(calls.slice(1).map((c) => [c.method, c.url, c.body])).toEqual([
      [
        'PATCH',
        'https://api.github.com/repos/owner/repo/issues/3',
        { state: 'closed' },
      ],
      [
        'POST',
        'https://api.github.com/repos/owner/repo/issues/3/comments',
        { body: 'x' },
      ],
      [
        'POST',
        'https://api.github.com/repos/owner/repo/issues',
        { title: 't', body: 'b', labels: [] },
      ],
    ]);
  });

  test.each([
    ['a check that looked at no package', { packages: 0, findings: [] }],
    ['a file without findings', { packages: 3 }],
    ['an empty object', {}],
  ])('is not touched after %s', (_, content) => {
    const file = path.join(makeTemp(), 'findings.json');
    fs.writeFileSync(file, JSON.stringify(content));
    expect(() => script.readResult(file)).toThrow('not the result of a check');
  });
});
