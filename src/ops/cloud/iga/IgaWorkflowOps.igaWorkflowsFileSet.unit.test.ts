/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/iga/IgaWorkflowOps.igaWorkflowsFileSet
 *
 * The IGA workflows as a file set: `splitIgaWorkflowsConfig` and `mergeIgaWorkflowsConfig` (pure but for what the reader reads),
 * and `pullIgaWorkflowsConfig` and `pushIgaWorkflowsConfig` against a tenant that is an axios adapter. The golden folder
 * `src/test/golden/iga-workflows` holds what a tenant answers and the files that it gives.
 *
 * Hermetic: made-up workflows of the sample data; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  routedTenant,
  type RoutedTenant,
} from '../../../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../../../test/utils/FileSetGolden';
import {
  countingReader,
  filesBelow,
  reachableTextOf,
  readerOf,
  restoreAdapter,
} from '../../../test/utils/FileSetTestKit';
import { type FileSetReader } from '../../../utils/FileSetUtils';
import { FrodoError } from '../../FrodoError';
import IgaWorkflowOps, {
  mergeIgaWorkflowsConfig,
  pullIgaWorkflowsConfig,
  pushIgaWorkflowsConfig,
  splitIgaWorkflowsConfig,
} from './IgaWorkflowOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../../../test/golden/iga-workflows', import.meta.url)
);
const entities = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));
const goldenFiles = (): Record<string, string> =>
  filesBelow(join(GOLDEN, 'files'));

const LIST =
  'GET /iga/governance/workflow?_queryString=&_pageSize=10000&_pagedResultsOffset=0';
const PUBLISH = 'POST /iga/governance/workflow?_action=publish';
const DRAFT = (id: string) => `PUT /iga/governance/workflow/${id}`;

type Obj = Record<string, unknown>;

/** A version of a workflow as a tenant answers it. */
const workflow = (id: unknown, more: Obj = {}): Obj => ({
  id,
  name: typeof id === 'string' ? id : 'zion',
  mutable: true,
  status: 'published',
  steps: [],
  ...more,
});

const scriptStep = (name: string, more: Obj = {}): Obj => ({
  displayName: 'Check',
  name,
  type: 'scriptTask',
  scriptTask: { language: 'javascript', script: 'done();', nextStep: [] },
  ...more,
});

/** The paths of the files of a split, and its findings by their type and id. */
const splitOf = (workflows: unknown, includeReadOnly?: boolean) => {
  const result = splitIgaWorkflowsConfig({ workflows, includeReadOnly });
  return {
    ...result,
    paths: result.fileSet.files.map(({ path }) => path),
    found: result.findings.map(({ kind, id }) => [kind, id]),
    contentOf: (path: string) =>
      result.fileSet.files.find((file) => file.path === path)?.content,
  };
};

const fileOf = (id: string, name = id) => `iga/workflows/${name}/${name}.json`;

/** The files of one workflow with no steps, and the steps given as they are. */
const workflowFiles = (
  name: string,
  data: Obj,
  steps: Record<string, { json: unknown; js?: string }> = {}
): Record<string, string> => {
  const folder = `iga/workflows/${name}`;
  const files: Record<string, string> = {
    [`${folder}/${name}.json`]:
      typeof data.raw === 'string' ? data.raw : JSON.stringify(data),
  };
  for (const [step, { json, js }] of Object.entries(steps)) {
    files[`${folder}/steps/${step}/${step}.json`] =
      typeof json === 'string' ? json : JSON.stringify(json);
    if (js !== undefined) files[`${folder}/steps/${step}/${step}.js`] = js;
  }
  return files;
};

const held = (id: string, more: Obj = {}): Obj => ({
  id,
  name: id,
  mutable: true,
  ...more,
});

/** A tenant that has IGA: it answers the list, a publish and an update, and the lists of the ESVs. */
function tenantWith(
  workflows: unknown[] = entities(),
  variables: string[] = []
): RoutedTenant {
  const page = (ids: string[]) => ({
    data: { result: ids.map((_id) => ({ _id, loaded: true })) },
  });
  const tenant = routedTenant(
    {
      [LIST]: {
        data: {
          result: workflows,
          resultCount: workflows.length,
          totalCount: workflows.length,
        },
      },
      [PUBLISH]: { data: {} },
      'PUT /iga/governance/workflow/*': { data: {} },
      'GET /environment/variables': page(variables),
      'GET /environment/secrets': page([]),
    },
    { scope: 'fr:iga:* fr:idc:esv:read' }
  );
  tenant.state.setIsIGA(true);
  return tenant;
}

/** The writes of a tenant: the requests that are not reads. */
const writes = (tenant: RoutedTenant) =>
  tenant.requests().filter(({ method }) => method !== 'GET');

const push = (
  tenant: RoutedTenant,
  files: Record<string, string>,
  draft?: boolean
) =>
  pushIgaWorkflowsConfig({
    reader: readerOf(files),
    draft,
    state: tenant.state,
  });

describe('splitIgaWorkflowsConfig', () => {
  it('gives the golden file set, byte for byte: the workflows and their steps, the scripts apart, and a notice for the draft that is left out', () => {
    const result = splitOf(entities());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.found).toEqual([['notice', 'zionGrant']]);
  });

  it('gives the same files and findings whatever order the tenant answered in, and changes nothing it was given', () => {
    const given = entities().reverse();
    const before = structuredClone(given);

    const result = splitOf(given);

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.found).toEqual([['notice', 'zionGrant']]);
    expect(given).toEqual(before);
  });

  it('writes the read only workflows as well when they are asked for, and still owns the folder', () => {
    const result = splitOf(entities(), true);

    expect(result.paths).toContain(
      fileOf('basicZionGrant', 'basic-zion-grant')
    );
    expect(result.fileSet.ownedFolders).toEqual(['iga/workflows']);
    expect(splitOf(entities(), false).paths).not.toContain(
      fileOf('basicZionGrant', 'basic-zion-grant')
    );
  });

  it('writes the published version of a workflow that has a draft too, in either order, and says so', () => {
    const draft = workflow('a', { status: 'draft', description: 'draft' });
    const published = workflow('a', { description: 'published' });

    for (const list of [
      [draft, published],
      [published, draft],
    ]) {
      const result = splitOf(list);
      expect(JSON.parse(result.contentOf(fileOf('a'))!).description).toBe(
        'published'
      );
      expect(result.found).toEqual([['notice', 'a']]);
      expect(result.fileSet.ownedFolders).toEqual(['iga/workflows']);
    }
  });

  it('writes a draft that has no published version, with no finding', () => {
    const result = splitOf([workflow('a', { status: 'draft' })]);

    expect(result.paths).toEqual([fileOf('a')]);
    expect(result.findings).toEqual([]);
  });

  it('writes the first of two entries of one version and reports a collision', () => {
    const result = splitOf([
      workflow('a', { description: 'first' }),
      workflow('a', { description: 'second' }),
    ]);

    expect(JSON.parse(result.contentOf(fileOf('a'))!).description).toBe(
      'first'
    );
    expect(result.found).toEqual([['collision', 'a']]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('leaves a read only published version out of the pair, so that the draft that can be changed is written', () => {
    const list = [
      workflow('a', { mutable: false }),
      workflow('a', { status: 'draft', description: 'draft' }),
    ];

    const result = splitOf(list);

    expect(JSON.parse(result.contentOf(fileOf('a'))!).status).toBe('draft');
    expect(result.findings).toEqual([]);
    expect(splitOf(list, true).found).toEqual([['notice', 'a']]);
  });

  it('owns the folder of a tenant that has no workflow', () => {
    const result = splitOf([]);

    expect(result.fileSet).toEqual({
      files: [],
      ownedFolders: ['iga/workflows'],
    });
    expect(result.findings).toEqual([]);
  });

  it.each([
    ['nothing', undefined],
    ['an object', { result: [] }],
    [
      'a revoked Proxy',
      (() => {
        const { proxy, revoke } = Proxy.revocable([], {});
        revoke();
        return proxy;
      })(),
    ],
  ])('throws for an answer that is %s and not a list', (_what, answer) => {
    expect(() => splitIgaWorkflowsConfig({ workflows: answer })).toThrow(
      'holds no list of workflows'
    );
  });

  it('reports every entry that is not a workflow with an id, writes the others, and owns no folder', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const list: unknown[] = [
      null,
      'a text',
      [],
      workflow(5),
      workflow(''),
      {},
      proxy,
      Object.defineProperty({}, 'id', {
        get: () => {
          throw new Error('no');
        },
        enumerable: true,
      }),
      workflow('kept'),
    ];
    list.length = 12;

    const result = splitOf(list);

    expect(result.paths).toEqual([fileOf('kept')]);
    expect(result.found).toEqual(
      Array.from({ length: 9 }, () => ['unreadable', undefined])
    );
    expect(result.findings[8].message).toBe(
      '3 of the places of the list hold no entry'
    );
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it.each(['..', 'a/b', 'a\\b', 'a?b', ';a', 'a%2e', 'a${b}', 'a\ud800'])(
    'refuses the id %j, which is not one name of a request path, and writes no file for it',
    (id) => {
      const result = splitOf([workflow(id, { name: 'zion' })]);

      expect(result.paths).toEqual([]);
      expect(result.found).toEqual([['refused', id]]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    }
  );

  it.each([5, undefined, '', null, '.', '..'])(
    'refuses a workflow whose name is %j, which no folder can have, and keeps the others',
    (name) => {
      const result = splitOf([workflow('a', { name }), workflow('b')]);

      expect(result.paths).toEqual([fileOf('b')]);
      expect(result.found).toEqual([['refused', 'a']]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    }
  );

  it('keeps a name that leaves its folder inside it, written with %XX', () => {
    const result = splitOf([
      workflow('a', {
        name: '../../x',
        steps: [scriptStep('../up', { displayName: '..' })],
      }),
    ]);

    expect(result.found).toEqual([]);
    for (const path of result.paths) {
      expect(path.split('/')).not.toContain('..');
      expect(path.startsWith('iga/workflows/..%2F..%2Fx/')).toBe(true);
    }
    expect(result.paths).toContain(
      'iga/workflows/..%2F..%2Fx/steps/.. - ..%2Fup/.. - ..%2Fup.js'
    );
  });

  it('gives two long names that differ only at the end two folders, shortened with a checksum of the whole name', () => {
    const start = 'z'.repeat(300);
    const result = splitOf([
      workflow('a', { name: `${start}1` }),
      workflow('b', { name: `${start}2` }),
    ]);

    const folders = result.paths.map((path) => path.split('/')[2]);
    expect(new Set(folders).size).toBe(2);
    for (const folder of folders) {
      expect(folder).toMatch(/^z+~[0-9a-f]{8}$/);
      expect(Buffer.byteLength(`${folder}.json`)).toBeLessThanOrEqual(255);
    }
    expect(result.findings).toEqual([]);
  });

  it('gives the folder of two workflows that differ only in case to the id that sorts first', () => {
    const result = splitOf([
      workflow('b', { name: 'Zion' }),
      workflow('a', { name: 'zion' }),
    ]);

    expect(result.paths).toEqual([fileOf('a', 'zion')]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'b',
        firstId: 'a',
        message: 'another workflow has the same folder name',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it.each([
    ['is not an object', [5], 'one of its steps is not an object'],
    ['has no name', [{}], 'one of its steps has no name that is a text'],
    [
      'has an empty name',
      [scriptStep('')],
      'one of its steps has no name that is a text',
    ],
    [
      'has a display name that is an object',
      [scriptStep('a', { displayName: {} })],
      'one of its steps has a display name that is not a text',
    ],
    [
      'has the folder of another step',
      [scriptStep('a'), scriptStep('a')],
      'two of its steps would have one folder name',
    ],
    [
      'differs only in case from another step',
      [scriptStep('a'), scriptStep('A', { displayName: 'check' })],
      'two of its steps would have one folder name',
    ],
    [
      'has a script that is not a text',
      [scriptStep('a', { scriptTask: { script: { file: '../x.js' } } })],
      'the script of one of its steps is not a text',
    ],
  ])(
    'refuses a workflow with a step that %s, and writes no file of it',
    (_what, steps, message) => {
      const result = splitOf([workflow('a', { steps }), workflow('b')]);

      expect(result.paths).toEqual([fileOf('b')]);
      expect(result.findings).toEqual([{ kind: 'refused', id: 'a', message }]);
    }
  );

  it.each([null, 'x', {}, new Array(2)])(
    'refuses a workflow whose steps are %j and not a list of steps',
    (steps) => {
      const result = splitOf([workflow('a', { steps })]);

      expect(result.paths).toEqual([]);
      expect(result.findings[0].message).toBe(
        'its steps are not a list of steps'
      );
    }
  );

  it('refuses a workflow that cannot be written to JSON, and keeps the others', () => {
    const result = splitOf([
      workflow('a', {
        staticNodes: {
          get startNode(): never {
            throw new Error('no');
          },
        },
      }),
      workflow('b'),
    ]);

    expect(result.paths).toEqual([fileOf('b')]);
    expect(result.findings).toEqual([
      { kind: 'refused', id: 'a', message: 'it cannot be written to a file' },
    ]);
  });

  it('takes no script out of a step that is not a script task', () => {
    const approval = scriptStep('s', { type: 'approvalTask' });

    const result = splitOf([workflow('a', { steps: [approval] })]);

    expect(result.paths.filter((path) => path.endsWith('.js'))).toEqual([]);
    expect(
      JSON.parse(
        result.contentOf('iga/workflows/a/steps/Check - s/Check - s.json')!
      ).scriptTask.script
    ).toBe('done();');
  });

  it.each(['', null, 0, false])(
    'leaves a script that is %j in the JSON of its step, with no file for it and no finding',
    (script) => {
      const step = scriptStep('s', { scriptTask: { script } });

      const result = splitOf([workflow('a', { steps: [step] })]);

      const folder = 'iga/workflows/a/steps/Check - s';
      expect(result.paths).toEqual([fileOf('a'), `${folder}/Check - s.json`]);
      expect(
        JSON.parse(result.contentOf(`${folder}/Check - s.json`)!).scriptTask
          .script
      ).toBe(script);
      expect(result.findings).toEqual([]);
    }
  );

  it('gives the findings of the ids in the order of the ids, whichever check made them', () => {
    const result = splitOf([
      workflow('b'),
      workflow('b'),
      workflow('a', { steps: [5] }),
    ]);

    expect(result.found).toEqual([
      ['refused', 'a'],
      ['collision', 'b'],
    ]);
  });

  it('takes a version whose status is neither draft nor published for one that is not published', () => {
    const result = splitOf([
      workflow('a', { status: 'draft', description: 'the draft' }),
      workflow('a', { status: 'archived', description: 'the other' }),
    ]);

    expect(JSON.parse(result.contentOf(fileOf('a'))!).description).toBe(
      'the draft'
    );
    expect(result.found).toEqual([['collision', 'a']]);
  });

  it('writes two workflows whose ids differ only in case, each into its folder', () => {
    const result = splitOf([
      workflow('x', { name: 'one' }),
      workflow('X', { name: 'two' }),
    ]);

    expect(result.paths).toEqual([fileOf('x', 'one'), fileOf('X', 'two')]);
    expect(result.findings).toEqual([]);
  });

  it('writes a workflow without steps, and a step that has no script as its JSON only', () => {
    const none = workflow('a');
    delete none.steps;
    const result = splitOf([
      none,
      workflow('b', {
        steps: [
          scriptStep('s', { scriptTask: { language: 'javascript' } }),
          { name: 't', type: 'approvalTask' },
        ],
      }),
    ]);

    expect(result.paths.filter((path) => path.endsWith('.js'))).toEqual([]);
    expect(result.paths).toContain(fileOf('a'));
    expect(result.paths).toContain(
      'iga/workflows/b/steps/undefined - t/undefined - t.json'
    );
  });

  describe('reads only what the entries hold themselves', () => {
    const POLLUTED = [
      'workflows',
      'id',
      'name',
      'mutable',
      'status',
      'steps',
      'displayName',
      'scriptTask',
      'script',
      'includeReadOnly',
    ];
    afterEach(() => {
      for (const name of POLLUTED) delete (Object.prototype as never)[name];
    });

    it('takes no list of workflows from Object.prototype', () => {
      (Object.prototype as Obj).workflows = [workflow('polluted')];

      expect(() => splitIgaWorkflowsConfig({} as never)).toThrow(
        'holds no list of workflows'
      );
    });

    it('takes no id, name, read only flag, status, steps or option from Object.prototype', () => {
      Object.assign(Object.prototype, {
        id: 'polluted',
        name: 'polluted',
        mutable: true,
        status: 'published',
        steps: [scriptStep('polluted')],
        scriptTask: { script: 'polluted();' },
        includeReadOnly: true,
      });

      const result = splitOf([
        { mutable: true },
        { id: 'noName', mutable: true },
        { id: 'readOnly', name: 'readOnly' },
        { id: 'a', name: 'a', mutable: true },
        workflow('b', { steps: [{ name: 's', type: 'scriptTask' }] }),
      ]);

      // a finding with no id of its own has the polluted one through its prototype: only its own counts
      expect(
        result.findings.map((finding) => [
          finding.kind,
          Object.hasOwn(finding, 'id') ? finding.id : undefined,
        ])
      ).toEqual([
        ['unreadable', undefined],
        ['refused', 'noName'],
      ]);
      expect(result.paths).toEqual([
        fileOf('a'),
        fileOf('b'),
        'iga/workflows/b/steps/undefined - s/undefined - s.json',
      ]);
    });
  });
});

describe('mergeIgaWorkflowsConfig', () => {
  it('reads each workflow with its steps in the order of their folders, the text of each script in the place of its reference', async () => {
    const tenant = tenantWith();

    const reads = await mergeIgaWorkflowsConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(reads.map(({ id, path }) => [id, path])).toEqual([
      // in the order of the folder names: `%` sorts before `-`
      ['zionRemove', 'iga/workflows/zion%2Fremove/zion%2Fremove.json'],
      ['zionGrant', 'iga/workflows/zion-grant/zion-grant.json'],
    ]);
    const steps = reads[1].object?.steps as Obj[];
    expect(steps.map(({ name }) => name)).toEqual([
      'approvalTask-1',
      'scriptTask-1',
    ]);
    expect((steps[1].scriptTask as Obj).script).toBe(
      "var subject = `matrix ${request.id}`;\nexecution.setVariable('subject', subject);\n"
    );
    // the escape of the file is taken off by the fill
    expect(JSON.stringify(steps[0])).toContain('managed/user/${owner}');
    expect(reads[0].object).not.toHaveProperty('steps');
  });

  it('reads no step of a read only workflow', async () => {
    const tenant = tenantWith();
    const { reader, asked } = countingReader(
      workflowFiles('a', held('a', { mutable: false }), {
        s: { json: 'not JSON' },
      })
    );

    const reads = await mergeIgaWorkflowsConfig({
      reader,
      state: tenant.state,
    });

    expect(reads).toEqual([
      expect.objectContaining({
        id: 'a',
        object: held('a', { mutable: false }),
      }),
    ]);
    expect(asked.read).toEqual(['iga/workflows/a/a.json']);
    expect(asked.listed).toEqual(['iga/workflows']);
  });

  it('takes only the folders: a file in the folder of the workflows or of the steps is not read', async () => {
    const tenant = tenantWith();
    const reads = await mergeIgaWorkflowsConfig({
      reader: readerOf({
        ...workflowFiles('a', held('a'), { s: { json: { name: 's' } } }),
        'iga/workflows/readme.json': 'not JSON',
        'iga/workflows/a/steps/note.json': 'not JSON',
      }),
      state: tenant.state,
    });

    expect(reads).toHaveLength(1);
    expect(reads[0].object?.steps).toEqual([{ name: 's' }]);
  });

  it('reads the folders in the order of their names, whatever order the reader lists them in', async () => {
    const inner = readerOf({
      ...workflowFiles('a', held('a'), {
        s: { json: { name: 's' } },
        t: { json: { name: 't' } },
      }),
      ...workflowFiles('b', held('b')),
    });
    const reader: FileSetReader = {
      readFile: (path) => inner.readFile(path),
      listDirectory: async (path) =>
        (await inner.listDirectory(path))?.reverse(),
    };

    const reads = await mergeIgaWorkflowsConfig({
      reader,
      state: tenantWith().state,
    });

    expect(reads.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(reads[0].object?.steps).toEqual([{ name: 's' }, { name: 't' }]);
  });

  it('sends a script that is an object without a file as the file of its step holds it', async () => {
    const step = {
      name: 's',
      type: 'scriptTask',
      scriptTask: { script: { source: 'done();' } },
    };
    const tenant = tenantWith();

    const outcomes = await push(
      tenant,
      workflowFiles('a', held('a'), { s: { json: step } })
    );

    expect(outcomes).toEqual([{ id: 'a' }]);
    expect((writes(tenant)[0].body as Obj).steps).toEqual([step]);
  });

  it('reads no file for a step that is not a script task, whatever its script holds', async () => {
    const step = {
      name: 's',
      type: 'approvalTask',
      scriptTask: { script: { file: 'nothing.js' } },
    };

    const reads = await mergeIgaWorkflowsConfig({
      reader: readerOf(workflowFiles('a', held('a'), { s: { json: step } })),
      state: tenantWith().state,
    });

    expect(reads[0].object?.steps).toEqual([step]);
  });

  it('gives nothing for a file set without the folder of the workflows', async () => {
    const tenant = tenantWith();

    await expect(
      mergeIgaWorkflowsConfig({ reader: readerOf({}), state: tenant.state })
    ).resolves.toEqual([]);
  });

  it('throws, with no request in the error, when the folder of the workflows cannot be listed', async () => {
    const reader: FileSetReader = {
      listDirectory: async () => {
        throw Object.assign(new Error('the store is down'), {
          config: { headers: { Authorization: 'Bearer canary-token' } },
        });
      },
      readFile: async () => undefined,
    };

    const error = await mergeIgaWorkflowsConfig({
      reader,
      state: tenantWith().state,
    }).then(
      () => undefined,
      (thrown: unknown) => thrown
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as Error).message).toContain(
      'Error listing the folder iga/workflows'
    );
    expect(reachableTextOf(error)).not.toContain('canary-token');
  });

  it.each([
    ['the folder of the steps cannot be listed', 'iga/workflows/a/steps'],
    ['a script cannot be read', 'iga/workflows/a/steps/s/s.js'],
  ])('keeps no request in the error when %s', async (_what, failing) => {
    const inner = readerOf(
      workflowFiles('a', held('a'), {
        s: {
          json: {
            name: 's',
            type: 'scriptTask',
            scriptTask: { script: { file: 's.js' } },
          },
          js: 'done();',
        },
      })
    );
    const refuse = (): never => {
      throw Object.assign(new Error('the store is down'), {
        config: { headers: { Authorization: 'Bearer canary-token' } },
      });
    };
    const reader: FileSetReader = {
      listDirectory: async (path) =>
        path === failing ? refuse() : inner.listDirectory(path),
      readFile: async (path) =>
        path === failing ? refuse() : inner.readFile(path),
    };
    const tenant = tenantWith();

    const outcomes = await pushIgaWorkflowsConfig({
      reader,
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(reachableTextOf(outcomes)).toContain('the store is down');
    expect(reachableTextOf(outcomes)).not.toContain('canary-token');
    expect(writes(tenant)).toEqual([]);
  });

  it('never asks the reader for the files of a folder whose name is not one name of a file', async () => {
    const asked: string[] = [];
    const inner = readerOf(workflowFiles('a', held('a')));
    const reader: FileSetReader = {
      listDirectory: async (path) => [
        ...((await inner.listDirectory(path)) ?? []),
        { name: '..', isDirectory: true },
        // a name of more bytes than a file name can hold
        { name: 'z'.repeat(300), isDirectory: true },
      ],
      readFile: async (path) => {
        asked.push(path);
        return inner.readFile(path);
      },
    };

    const reads = await mergeIgaWorkflowsConfig({
      reader,
      state: tenantWith().state,
    });

    expect(reads[0].error?.message).toContain(
      'The reader listed a folder of iga/workflows whose name is not one name of a file: ".."'
    );
    // the steps of `a` are refused for the same reason
    expect(reads[1].error?.message).toContain('iga/workflows/a/steps');
    expect(reads[2].error?.message).toContain('more than 255 bytes');
    expect(asked).toEqual(['iga/workflows/a/a.json']);
  });
});

describe('pushIgaWorkflowsConfig', () => {
  it('publishes each workflow that can be changed, in the order of the folders, with its steps and scripts', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, goldenFiles());

    expect(outcomes).toEqual([{ id: 'zionRemove' }, { id: 'zionGrant' }]);
    expect(tenant.seen()).toEqual([PUBLISH, PUBLISH]);
    const [remove, grant] = tenant.requests().map(({ body }) => body as Obj);
    expect([grant.id, grant.status, remove.id, remove.status]).toEqual([
      'zionGrant',
      'published',
      'zionRemove',
      'published',
    ]);
    expect(
      (grant.steps as { scriptTask?: { script?: string } }[])[1].scriptTask
        ?.script
    ).toContain('matrix ${request.id}');
  });

  it('saves each workflow as a draft, under its id, when asked to', async () => {
    const tenant = tenantWith();

    await push(tenant, goldenFiles(), true);

    expect(tenant.seen()).toEqual([DRAFT('zionRemove'), DRAFT('zionGrant')]);
    expect(tenant.requests().map(({ body }) => (body as Obj).status)).toEqual([
      'draft',
      'draft',
    ]);
  });

  it('publishes when the draft option is given as false, and takes none from Object.prototype', async () => {
    const tenant = tenantWith();
    (Object.prototype as Obj).draft = true;
    try {
      await push(tenant, workflowFiles('a', held('a')), false);
      await pushIgaWorkflowsConfig({
        reader: readerOf(workflowFiles('a', held('a'))),
        state: tenant.state,
      });
    } finally {
      delete (Object.prototype as Obj).draft;
    }

    expect(tenant.seen()).toEqual([PUBLISH, PUBLISH]);
  });

  it('skips a read only workflow: an outcome says so, nothing is read of its steps and nothing is sent for it', async () => {
    const tenant = tenantWith();

    const outcomes = await push(tenant, {
      ...workflowFiles('a', held('a', { mutable: false }), {
        s: { json: 'not JSON' },
      }),
      ...workflowFiles('b', { id: 'b', name: 'b' }),
      ...workflowFiles('c', held('c')),
    });

    expect(outcomes).toEqual([
      { id: 'a', skipped: 'the workflow is read only, so it is never written' },
      { id: 'b', skipped: 'the workflow is read only, so it is never written' },
      { id: 'c' },
    ]);
    expect(writes(tenant).map(({ body }) => (body as Obj).id)).toEqual(['c']);
  });

  it('writes the other workflows when one fails, and keeps no request in the error', async () => {
    const tenant = tenantWith();
    tenant.route({
      [PUBLISH]: ({ body }) =>
        (body as Obj).id === 'a' ? { status: 500, data: {} } : { data: {} },
    });

    const outcomes = await push(tenant, {
      ...workflowFiles('a', held('a')),
      ...workflowFiles('b', held('b')),
    });

    expect(outcomes.map(({ id, error }) => [id, error?.message])).toEqual([
      ['a', 'Error processing a'],
      ['b', undefined],
    ]);
    expect(reachableTextOf(outcomes)).not.toContain('sample-bearer-token');
  });

  it('refuses a workflow whose script names an ESV that the tenant does not hold, and writes it when the state allows it', async () => {
    const files = {
      ...workflowFiles('a', held('a'), {
        s: {
          json: {
            name: 's',
            type: 'scriptTask',
            scriptTask: { script: { file: 's.js' } },
          },
          js: 'open(&{esv.example.name});',
        },
      }),
      ...workflowFiles('b', held('b')),
    };
    const tenant = tenantWith();

    const outcomes = await push(tenant, files);

    expect(outcomes[0].error?.originalErrors[0].message).toContain(
      '&{esv.example.name}'
    );
    expect(outcomes[1]).toEqual({ id: 'b' });
    expect(writes(tenant).map(({ body }) => (body as Obj).id)).toEqual(['b']);

    const allowed = tenantWith();
    allowed.state.setAllowUnresolvedEsvPlaceholders(true);
    expect((await push(allowed, files))[0]).toEqual({ id: 'a' });
  });

  describe('a workflow that cannot be used is an outcome of its own, and nothing is sent for it', () => {
    const SCRIPT = (file: unknown) => ({
      name: 's',
      type: 'scriptTask',
      scriptTask: { script: { file } },
    });
    const raw = (text: string) => ({ raw: text }) as Obj;

    it.each<[string, Record<string, string>, string]>([
      ['has no JSON', { 'iga/workflows/a/other.json': '{}' }, 'does not exist'],
      ['is not JSON', workflowFiles('a', raw('{')), 'Error parsing JSON'],
      [
        'is a list',
        workflowFiles('a', raw('[]')),
        'does not hold a JSON object',
      ],
      ['holds no id', workflowFiles('a', { name: 'a' }), 'holds no id'],
      [
        'holds an id that is a number',
        workflowFiles('a', raw('{"id":5}')),
        'holds no id',
      ],
      [
        'holds an id that leaves its path',
        workflowFiles('a', held('..')),
        'not one name',
      ],
      [
        'holds a placeholder that fills to no name as its id',
        workflowFiles('a', held('${ZION_ID}')),
        'holds an id that is not one name',
      ],
      [
        'holds an id that a member of a placeholder writes',
        workflowFiles(
          'a',
          raw('{"id":"a","${ZION_MEMBER}":"b","mutable":true}')
        ),
        'holds a placeholder in the name of a member',
      ],
      [
        'holds a placeholder without quotes that fills to no name as its id',
        workflowFiles('a', raw('{"id":${ZION_WHOLE_ID},"mutable":true}')),
        'holds an id that is not one name',
      ],
      [
        'holds a value without quotes that is more than one JSON value',
        workflowFiles('a', raw('{"id":"a","mutable":${ZION_TWO}}')),
        'is not one JSON value',
      ],
      [
        'has a step without JSON',
        {
          ...workflowFiles('a', held('a')),
          'iga/workflows/a/steps/s/other.json': '{}',
        },
        'iga/workflows/a/steps/s/s.json does not exist',
      ],
      [
        'has a step that is no object',
        workflowFiles('a', held('a'), { s: { json: '5' } }),
        'does not hold a JSON object',
      ],
      [
        'refers to a script that is not there',
        workflowFiles('a', held('a'), { s: { json: SCRIPT('s.js') } }),
        'The file of the script of iga/workflows/a/steps/s/s.json does not exist',
      ],
      [
        'refers to a script outside the folder of its step',
        workflowFiles('a', held('a'), { s: { json: SCRIPT('../x.js') } }),
        'not inside the folder of the step',
      ],
      [
        'refers to a script by an absolute path',
        workflowFiles('a', held('a'), { s: { json: SCRIPT('/etc/passwd') } }),
        'not inside the folder of the step',
      ],
      [
        'refers to a script by a name that a placeholder makes',
        workflowFiles('a', held('a'), {
          s: { json: SCRIPT('${ZION_FILE}'), js: 'done();' },
        }),
        'a reference never does',
      ],
      [
        'refers to a script by an empty text',
        workflowFiles('a', held('a'), { s: { json: SCRIPT('') } }),
        'not a text that is not empty',
      ],
      [
        'refers to a script by a number',
        workflowFiles('a', held('a'), { s: { json: SCRIPT(5) } }),
        'not a text that is not empty',
      ],
    ])('a workflow that %s', async (_what, files, message) => {
      const tenant = tenantWith();
      tenant.state.setEnv('ZION_ID', 'filled/x');
      tenant.state.setEnv('ZION_MEMBER', 'id');
      tenant.state.setEnv('ZION_WHOLE_ID', '"filled/x"');
      tenant.state.setEnv('ZION_TWO', 'true,"id":"filled"');
      tenant.state.setEnv('ZION_FILE', 's.js');

      const outcomes = await push(tenant, {
        ...files,
        ...workflowFiles('b', held('b')),
      });

      expect(outcomes).toHaveLength(2);
      expect(outcomes[0].id).toBe('iga/workflows/a/a.json');
      const messages = [
        outcomes[0].error?.message,
        ...(outcomes[0].error?.originalErrors ?? []).map(
          (original) => original.message
        ),
      ].join('\n');
      expect(messages).toContain(message);
      expect(outcomes[1]).toEqual({ id: 'b' });
      expect(writes(tenant).map(({ body }) => (body as Obj).id)).toEqual(['b']);
    });

    it('fails the later of two folders that hold one id, also in another case', async () => {
      const tenant = tenantWith();

      const outcomes = await push(tenant, {
        ...workflowFiles('a', held('ZionId')),
        ...workflowFiles('b', held('ZIONID')),
      });

      expect(outcomes[0]).toEqual({ id: 'ZionId' });
      expect(outcomes[1].id).toBe('iga/workflows/b/b.json');
      expect(outcomes[1].error?.originalErrors[0].message).toContain(
        'the same id as the file iga/workflows/a/a.json'
      );
      expect(writes(tenant)).toHaveLength(1);
    });
  });

  it.each([
    ['a tenant without IGA', 'cloud'],
    ['a ForgeOps deployment', 'forgeops'],
  ])(
    'skips on %s: one outcome, no file is read and no request is sent',
    async (_what, deployment) => {
      const tenant = tenantWith();
      if (deployment === 'cloud') tenant.state.setIsIGA(false);
      else tenant.state.setDeploymentType(deployment);
      const { reader, asked } = countingReader(goldenFiles());

      const outcomes = await pushIgaWorkflowsConfig({
        reader,
        state: tenant.state,
      });

      expect(outcomes).toEqual([
        {
          id: 'iga/workflows',
          skipped: 'the tenant does not offer IGA workflows',
        },
      ]);
      expect([tenant.seen(), asked.listed, asked.read]).toEqual([[], [], []]);
    }
  );

  it('is on the facade with the state of its instance, and passes the draft option on', async () => {
    const tenant = tenantWith();

    await IgaWorkflowOps(tenant.state).pushIgaWorkflowsConfig(
      readerOf(workflowFiles('a', held('a'))),
      true
    );

    expect(tenant.seen()).toEqual([DRAFT('a')]);
  });
});

describe('pullIgaWorkflowsConfig', () => {
  it('sends one request, the list of the workflows, and gives the golden file set', async () => {
    const tenant = tenantWith();

    const result = await pullIgaWorkflowsConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([LIST]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });

  it('passes the option for read only workflows on, from the facade', async () => {
    const tenant = tenantWith();

    const result = await IgaWorkflowOps(tenant.state).pullIgaWorkflowsConfig(
      true
    );

    expect(result.fileSet.files.map(({ path }) => path)).toContain(
      fileOf('basicZionGrant', 'basic-zion-grant')
    );
  });

  it('takes the option for read only workflows from no prototype', async () => {
    const tenant = tenantWith();
    (Object.prototype as Obj).includeReadOnly = true;
    let paths: string[];
    try {
      const result = await pullIgaWorkflowsConfig({ state: tenant.state });
      paths = result.fileSet.files.map(({ path }) => path);
    } finally {
      delete (Object.prototype as Obj).includeReadOnly;
    }

    expect(paths).toContain(fileOf('zionGrant', 'zion-grant'));
    expect(paths).not.toContain(fileOf('basicZionGrant', 'basic-zion-grant'));
  });

  it('gives a notice, an empty file set that owns nothing and no request on a tenant without IGA', async () => {
    const tenant = tenantWith();
    tenant.state.setIsIGA(false);

    const result = await pullIgaWorkflowsConfig({ state: tenant.state });

    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        { kind: 'notice', message: 'the tenant does not offer IGA workflows' },
      ],
    });
    expect(tenant.seen()).toEqual([]);
  });

  it('throws an error that holds no request when the workflows cannot be read', async () => {
    const tenant = tenantWith();
    tenant.route({ [LIST]: { status: 500, data: {} } });

    const error = await pullIgaWorkflowsConfig({ state: tenant.state }).then(
      () => undefined,
      (thrown: unknown) => thrown
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as Error).message).toContain('Error reading workflows');
    expect(reachableTextOf(error)).not.toContain('sample-bearer-token');
  });
});
