/**
 * Run tests
 *
 *        npm run test:only -- src/ops/cloud/iga/IgaWorkflowOps.igaWorkflowsSelect
 *
 * The selection of one IGA workflow (`{ id }` or `{ name }`) in the split, the merge, the pull and the push of the file set.
 * What the functions do without a selection is pinned apart (`FileSetSelect.defaults.igaWorkflows`).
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
import {
  countingReader,
  filesBelow,
  restoreAdapter,
} from '../../../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  HOSTILE_SELECTIONS,
  ODD_BUT_FINE_SELECTIONS,
} from '../../../test/utils/HostileSelections';
import { type ObjectSelector } from '../../OpsTypes';
import IgaWorkflowOps, {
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

type Obj = Record<string, unknown>;

const workflow = (id: string, more: Obj = {}): Obj => ({
  id,
  name: id,
  mutable: true,
  status: 'published',
  steps: [],
  ...more,
});

const fileOf = (id: string, name = id) => `iga/workflows/${name}/${name}.json`;

/** The files of workflows with no steps, each in a folder of its own. */
const filesOf = (...workflows: Obj[]): Record<string, string> =>
  Object.fromEntries(
    workflows.map((w) => [
      fileOf(w.folder as string, w.folder as string),
      JSON.stringify(w),
    ])
  );
const inFolder = (folder: string, more: Obj = {}): Obj => ({
  folder,
  ...workflow(folder, more),
});

function tenantWith(workflows: unknown[] = entities()): RoutedTenant {
  const tenant = routedTenant(
    {
      [LIST]: { data: { result: workflows, resultCount: workflows.length } },
      [PUBLISH]: { data: {} },
      'PUT /iga/governance/workflow/*': { data: {} },
      'GET /environment/variables': { data: { result: [] } },
      'GET /environment/secrets': { data: { result: [] } },
    },
    { scope: 'fr:iga:* fr:idc:esv:read' }
  );
  tenant.state.setIsIGA(true);
  return tenant;
}

const select = (workflows: unknown, selection: unknown, readOnly?: boolean) =>
  splitIgaWorkflowsConfig({
    workflows,
    includeReadOnly: readOnly,
    select: selection as ObjectSelector,
  });

const paths = (result: ReturnType<typeof select>) =>
  result.fileSet.files.map(({ path }) => path);

const bodyIds = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) => method !== 'GET')
    .map(({ body }) => (body as Obj).id);

describe('the pull of one workflow', () => {
  it.each([
    ['its id', { id: 'zionGrant' }],
    ['its name', { name: 'zion-grant' }],
  ])(
    'gives the files of that workflow only, byte for byte as the pull of all of them, when it is named by %s',
    (_how, selection) => {
      const all = splitIgaWorkflowsConfig({ workflows: entities() });

      const result = select(entities(), selection);

      expect(result.fileSet.files).toEqual(
        all.fileSet.files.filter(({ path }) =>
          path.startsWith('iga/workflows/zion-grant/')
        )
      );
      expect(result.fileSet.ownedFolders).toEqual([]);
      expect(result.findings).toEqual([
        {
          ...all.findings[0],
          name: 'zion-grant',
        },
      ]);
    }
  );

  it('leaves out the findings of the other workflows and the entries that are not named', () => {
    const result = select(
      [null, workflow('a'), workflow('..'), workflow('b', { name: 5 })],
      { id: 'a' }
    );

    expect(paths(result)).toEqual([fileOf('a')]);
    expect(result.findings).toEqual([]);
  });

  it('says nothing about the holes of a sparse list when a workflow is selected', () => {
    const list: unknown[] = [workflow('a'), workflow('b')];
    list.length = 5;

    const result = select(list, { id: 'a' });

    expect(paths(result)).toEqual([fileOf('a')]);
    expect(result.findings).toEqual([]);
  });

  it('keeps an entry without a usable id when the selection names it by its name', () => {
    const result = select([{ name: 'zion' }, workflow('b', { name: 'x' })], {
      name: 'zion',
    });

    expect(paths(result)).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        name: 'zion',
        message: 'the entry is not an object that holds an id that is a text',
      },
    ]);
  });

  it.each([
    ['id', { id: 'nothing' }],
    ['name', { name: 'nothing' }],
  ])(
    'says that the list holds no workflow with the %s asked for, and owns no folder',
    (member, selection) => {
      const result = select(entities(), selection);

      expect(paths(result)).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          ...selection,
          message: `the list holds no workflow with this ${member} (a read only workflow is left out unless it is asked for)`,
        },
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    }
  );

  it('matches the name of the version that would be written: the published one when there is a draft too', () => {
    const list = [
      workflow('a', { status: 'draft', name: 'old' }),
      workflow('a', { name: 'new' }),
    ];

    expect(select(list, { name: 'old' }).fileSet.files).toEqual([]);
    expect(paths(select(list, { name: 'new' }))).toEqual([fileOf('a', 'new')]);
  });

  it('finds a read only workflow only when read only workflows are asked for', () => {
    const list = [workflow('a', { mutable: false })];

    expect(select(list, { id: 'a' }).findings).toHaveLength(1);
    expect(paths(select(list, { id: 'a' }, true))).toEqual([fileOf('a')]);
  });

  it('keeps the folder name of the id that sorts first, whichever of the two is selected', () => {
    const list = [
      workflow('a', { name: 'zion' }),
      workflow('b', { name: 'Zion' }),
    ];
    const collision = {
      kind: 'collision',
      id: 'b',
      firstId: 'a',
      message: 'another workflow has the same folder name',
    };

    const second = select(list, { id: 'b' });
    expect(paths(second)).toEqual([]);
    expect(second.findings).toEqual([{ ...collision, name: 'Zion' }]);

    const first = select(list, { id: 'a' });
    expect(paths(first)).toEqual([fileOf('a', 'zion')]);
    // the finding is about b, which has the folder name of the selected a; it carries no name of a
    expect(first.findings).toEqual([collision]);
  });

  it('gives the refusal of a selected workflow and no finding that it is not there', () => {
    const result = select([workflow('a', { name: '..' })], { id: 'a' });

    expect(result.findings).toEqual([
      expect.objectContaining({ kind: 'refused', id: 'a', name: '..' }),
    ]);
  });

  it('takes no name from Object.prototype, for a workflow and for an entry without an id', () => {
    Object.assign(Object.prototype, { name: 'zion' });
    try {
      const result = select([{ id: 'a', mutable: true }, { mutable: true }], {
        name: 'zion',
      });
      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ message }) => message)).toEqual([
        'the list holds no workflow with this name (a read only workflow is left out unless it is asked for)',
      ]);
    } finally {
      delete (Object.prototype as Obj).name;
    }
  });

  it('sends the one request of the pull of every workflow, from the facade', async () => {
    const tenant = tenantWith();

    const result = await IgaWorkflowOps(tenant.state).pullIgaWorkflowsConfig(
      false,
      { name: 'zion/remove' }
    );

    expect(tenant.seen()).toEqual([LIST]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      'iga/workflows/zion%2Fremove/zion%2Fremove.json',
    ]);
  });
});

describe('the push of one workflow', () => {
  const two = () =>
    filesOf(
      inFolder('a'),
      inFolder('b', { description: '&{esv.missing.name}' })
    );

  it.each([
    ['its id', { id: 'a' }],
    ['its name', { name: 'a' }],
  ])(
    'writes that workflow only and checks no ESV of the others, when it is named by %s',
    async (_how, selection) => {
      const tenant = tenantWith();

      const outcomes = await pushIgaWorkflowsConfig({
        reader: countingReader(two()).reader,
        select: selection as ObjectSelector,
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'a' }]);
      expect(bodyIds(tenant)).toEqual(['a']);
      expect(tenant.seen()).toEqual([PUBLISH]);
    }
  );

  it('reads the steps of the selected workflow only', async () => {
    const tenant = tenantWith();
    const { reader, asked } = countingReader(goldenFiles());

    await IgaWorkflowOps(tenant.state).pushIgaWorkflowsConfig(reader, false, {
      id: 'zionRemove',
    });

    expect(asked.listed).toEqual([
      'iga/workflows',
      'iga/workflows/zion%2Fremove/steps',
      // the workflow has no folder of steps: the folder above is looked at for one that is spelled otherwise
      'iga/workflows/zion%2Fremove',
    ]);
    expect(bodyIds(tenant)).toEqual(['zionRemove']);
  });

  it('leaves a folder that cannot be used alone when the selected workflow is in another one, and fails for it when none is', async () => {
    const files = { ...two(), 'iga/workflows/c/c.json': '{' };
    const tenant = tenantWith();
    const run = (selection: ObjectSelector) =>
      pushIgaWorkflowsConfig({
        reader: countingReader(files).reader,
        select: selection,
        state: tenant.state,
      });

    const found = await run({ id: 'a' });
    expect(found).toEqual([
      { id: 'a' },
      {
        id: 'iga/workflows/c/c.json',
        skipped: expect.stringContaining('the file cannot be used'),
      },
    ]);

    const missing = await run({ id: 'nothing' });
    expect(missing).toEqual([
      { id: 'iga/workflows/c/c.json', error: expect.anything() },
    ]);
  });

  it.each([
    ['id', { id: 'nothing' }, 'nothing'],
    ['name', { name: 'nothing' }, 'iga/workflows'],
  ])(
    'gives one outcome with an error when no folder holds the selected %s',
    async (_member, selection, id) => {
      const tenant = tenantWith();

      const outcomes = await pushIgaWorkflowsConfig({
        reader: countingReader(two()).reader,
        select: selection as ObjectSelector,
        state: tenant.state,
      });

      expect(outcomes).toHaveLength(1);
      expect(outcomes[0].id).toBe(id);
      expect(outcomes[0].error?.message).toContain(
        'No folder of iga/workflows holds the workflow that was selected.'
      );
      expect(tenant.seen()).toEqual([]);
    }
  );

  it('fails the selected workflow when a later folder holds its id again', async () => {
    const tenant = tenantWith();

    const outcomes = await pushIgaWorkflowsConfig({
      reader: countingReader({
        ...filesOf(inFolder('a')),
        'iga/workflows/z/z.json': JSON.stringify(workflow('a')),
      }).reader,
      select: { id: 'a' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id }) => id)).toEqual([
      'a',
      'iga/workflows/z/z.json',
    ]);
    expect(outcomes[1].error).toBeDefined();
    expect(bodyIds(tenant)).toEqual(['a']);
  });
});

describe('a selection that is refused', () => {
  it('is refused before the tenant is asked whether it has IGA: a pull gives the refused finding and a push throws', async () => {
    const tenant = tenantWith();
    tenant.state.setIsIGA(false);
    const selection = { prefixes: ['a'] } as ObjectSelector;

    const pulled = await pullIgaWorkflowsConfig({
      select: selection,
      state: tenant.state,
    });
    expect(pulled.findings.map(({ kind }) => kind)).toEqual(['refused']);

    await expect(
      pushIgaWorkflowsConfig({
        reader: countingReader(goldenFiles()).reader,
        select: selection,
        state: tenant.state,
      })
    ).rejects.toThrow('this type does not take');
  });

  const PREFIXES = [['prefixes', () => ({ prefixes: ['a'] })]] as const;

  it.each([...HOSTILE_SELECTIONS, ...PREFIXES])(
    'gives one refused finding for %s, sends nothing on a pull, and throws on a push before anything is read',
    async (_label, make) => {
      const tenant = tenantWith();
      const { reader, asked } = countingReader(goldenFiles());

      const pulled = await pullIgaWorkflowsConfig({
        select: make() as ObjectSelector,
        state: tenant.state,
      });
      const pushed = await pushIgaWorkflowsConfig({
        reader,
        select: make() as ObjectSelector,
        state: tenant.state,
      }).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(pulled.fileSet.files).toEqual([]);
      expect(pulled.findings).toHaveLength(1);
      expect(pulled.findings[0].kind).toBe('refused');
      expect(pushed).toBeInstanceOf(Error);
      expect((pushed as Error).message).not.toContain(CALLER_SECRET);
      expect([tenant.seen(), asked.listed, asked.read]).toEqual([[], [], []]);
    }
  );

  // the cases that name the workflow of this test, `a` with the name `A name`
  const FINE = ODD_BUT_FINE_SELECTIONS.filter(([, , taken]) => {
    const [member, value] = Object.entries(taken as Obj)[0];
    return (
      (member === 'id' && value === 'a') ||
      (member === 'name' && value === 'A name')
    );
  });

  it.each(FINE)('takes %s', (_label, make) => {
    const result = select([workflow('a', { name: 'A name' })], make());

    expect(result.findings).toEqual([]);
    expect(paths(result)).toEqual([fileOf('a', 'A name')]);
  });
});
