/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.namedLists
 *
 * The selection of one object, or of some, in the pull and the push of the custom nodes, the endpoints, the schedules, the
 * locales and the internal roles, and in the push of the email templates:
 *
 * - A pull sends the requests of the pull of every object and keeps what is about the selected ones: their files, byte for byte
 *   as the full pull writes them, and their findings. It owns no folder. A list that holds no object with the id or the name is a
 *   finding.
 * - A push uses the files of the selected objects only: nothing is read beyond the JSON of another one, and nothing is sent for
 *   it, whatever is wrong with it. A file that cannot be used at all stays a failure (the email templates leave it alone when a
 *   selected one was found), references that leave the folder are refused, and a selected object that nothing holds is one outcome
 *   with an error.
 * - A selection that is refused does nothing at all.
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { FrodoLib } from '../lib/FrodoLib';
import {
  countingReader,
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  CALLER_SECRET,
  HOSTILE_SELECTIONS,
  ODD_BUT_FINE_SELECTIONS,
} from '../test/utils/HostileSelections';
import {
  listingTenant,
  NAMED_KEYS,
  NAMED_TYPES,
  outcomeData,
  reference,
  type NamedType,
} from '../test/utils/NamedListsKit';
import { type ObjectSelector, type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

/** The types whose pull takes a selector. The pull of the email templates takes the names of the templates instead. */
const PULLED = NAMED_KEYS.filter((key) => key !== 'email-templates');
/** The types whose objects have folders. */
const FOLDERED = NAMED_KEYS.filter((key) => NAMED_TYPES[key].folders);

const NAMES = ['zion', 'zion-two', 'matrix'];
const objectsOf = (type: NamedType, names = NAMES): unknown[] =>
  names.map((name) => type.tenant(name));
const filesOf = (type: NamedType, names = NAMES): Record<string, string> =>
  Object.assign({}, ...names.map((name) => type.files(name)));

/** The three members of a selection, each as it names the object `zion` (and, for the prefixes, the two that start so). */
const selections = (type: NamedType): [string, ObjectSelector, string[]][] => [
  ['id', { id: type.idOf('zion') }, ['zion']],
  ['name', { name: 'zion' }, ['zion']],
  ['prefixes', { prefixes: ['zio', 'nothing'] }, ['zion', 'zion-two']],
];

/** The paths of the files of a pull that are about one of the names. */
const pathsAbout = (
  type: NamedType,
  paths: string[],
  names: string[]
): string[] =>
  paths.filter((path) =>
    names.some((name) =>
      type.folders
        ? path.startsWith(`${type.folder}/${name}/`)
        : path === type.jsonPath(name)
    )
  );

const errorText = (outcome: PushOutcome): string =>
  outcome.error ? everythingOf(outcome.error) : '';

/** The last outcome of a push that selected an object that nothing holds. */
const missing = (type: NamedType, wanted: string) => ({
  id: wanted,
  message: expect.stringMatching(
    new RegExp(
      `^No ${type.folders ? 'folder' : 'file'} of the folder ${type.folder} holds the .+ that was selected\\.$`
    )
  ),
});

const lastOf = (outcomes: PushOutcome[]) => ({
  id: outcomes[outcomes.length - 1].id,
  message: outcomes[outcomes.length - 1].error?.message,
});

/** A push of some files, with what was read and what the tenant saw. */
async function push(
  type: NamedType,
  files: Record<string, string>,
  select: unknown,
  env: Record<string, string> = {}
) {
  const tenant = listingTenant();
  for (const [name, value] of Object.entries(env)) {
    tenant.state.setEnv(name, value);
  }
  const { reader, asked } = countingReader(files);
  const outcomes = await type.push({
    reader,
    select,
    state: tenant.state,
  });
  return { outcomes, asked, requests: tenant.requests() };
}

/** The writes of the requests, without the body. */
const writesOf = (requests: { method: string; path: string }[]): string[] =>
  requests
    .filter(({ method }) => method !== 'GET')
    .map(({ method, path }) => `${method} ${path}`);

describe.each(PULLED)('%s: a pull that is given a selection', (key) => {
  const type = NAMED_TYPES[key];

  const pull = async (objects: unknown[], select?: unknown) => {
    const tenant = listingTenant(objects);
    const result = await type.pull({ select, state: tenant.state });
    return { result, requests: tenant.requests() };
  };

  it.each(selections(type))(
    'by %s sends the requests of the full pull and keeps the files of the selected objects, byte for byte, and owns no folder',
    async (_member, select, names) => {
      const full = await pull(objectsOf(type));

      const { result, requests } = await pull(objectsOf(type), select);

      expect(requests).toEqual(full.requests);
      expect(result.findings).toEqual([]);
      expect(result.fileSet.ownedFolders).toEqual([]);
      const paths = result.fileSet.files.map((file) => file.path);
      expect(paths).toEqual(
        pathsAbout(
          type,
          full.result.fileSet.files.map((file) => file.path),
          names
        )
      );
      expect(paths.length).toBeGreaterThan(0);
      for (const file of result.fileSet.files) {
        expect(full.result.fileSet.files).toContainEqual(file);
      }
    }
  );

  it.each([
    ['id', { id: type.idOf('oracle') }, { id: type.idOf('oracle') }],
    ['name', { name: 'oracle' }, { name: 'oracle' }],
  ])(
    'by %s of no object is one finding that says so, and no file',
    async (member, select, about) => {
      const { result } = await pull(objectsOf(type), select);

      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          ...about,
          message: expect.stringMatching(
            new RegExp(`^the list holds no .+ with this ${member}$`)
          ),
        },
      ]);
    }
  );

  it('by prefixes that no name starts with is an empty answer, and no failure', async () => {
    const { result } = await pull(objectsOf(type), { prefixes: ['oracle'] });

    expect(result).toEqual({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    });
  });

  it('is told apart exactly: a name is not a prefix of another, no case is folded, and an id is not a name', async () => {
    for (const select of [{ name: 'zio' }, { name: 'Zion' }, { id: 'zion' }]) {
      const { result } = await pull(objectsOf(type), select);

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toHaveLength(1);
    }
  });

  it('keeps the findings about the selected object, with its name, and shows none about another', async () => {
    const objects = [
      type.tenant('zion', { _id: type.idOf('${ZION}') }),
      type.tenant('matrix', { _id: type.idOf('${MATRIX}') }),
      type.tenant('oracle'),
    ];
    const select =
      key === 'custom-nodes' || key === 'internal-roles'
        ? { name: 'zion' }
        : { id: type.idOf('${ZION}') };

    const { result } = await pull(objects, select);

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: 'refused',
        id: type.idOf('${ZION}'),
        name: expect.stringContaining(
          key === 'custom-nodes' || key === 'internal-roles' ? 'zion' : 'ZION'
        ),
      }),
    ]);
  });

  it('decides the names of the files as the full pull does: of two names that differ in case the loser gives no file and its collision, and the keeper its file and that collision', async () => {
    const objects = [type.tenant('Zion'), type.tenant('zion')];

    const keeper = await pull(objects, { name: 'Zion' });
    const loser = await pull(objects, { name: 'zion' });

    const collision = expect.objectContaining({
      kind: 'collision',
      id: type.idOf('zion'),
      firstId: type.idOf('Zion'),
      name: 'zion',
    });
    expect(keeper.result.fileSet.files.length).toBeGreaterThan(0);
    expect(keeper.result.findings).toEqual([collision]);
    expect(loser.result.fileSet.files).toEqual([]);
    expect(loser.result.findings).toEqual([collision]);
  });

  it.each(HOSTILE_SELECTIONS)(
    'refuses %s with one finding and sends nothing',
    async (_label, make) => {
      const { result, requests } = await pull(objectsOf(type), make());

      expect(requests).toEqual([]);
      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        { kind: 'refused', message: expect.any(String) },
      ]);
      expect(JSON.stringify(result.findings)).not.toContain(CALLER_SECRET);
    }
  );

  it.each(ODD_BUT_FINE_SELECTIONS)('takes %s', async (_label, make) => {
    const { result, requests } = await pull(objectsOf(type), make());

    expect(requests).not.toEqual([]);
    expect(result.findings.map((finding) => finding.kind)).not.toContain(
      'refused'
    );
  });

  it('is not moved by a member on `Object.prototype`: `select` there is no selection, and `selection` there changes nothing', async () => {
    const full = await pull(objectsOf(type));
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    prototype.select = { id: type.idOf('zion') };
    try {
      const polluted = await pull(objectsOf(type));

      expect(polluted.result).toEqual(full.result);
    } finally {
      delete prototype.select;
    }
  });
});

describe('the pull of one endpoint that is not a custom endpoint', () => {
  it('is its `not-of-type` finding, as in the full pull, and not a missing one', async () => {
    const type = NAMED_TYPES.endpoints;
    const tenant = listingTenant([
      type.tenant('linkedView'),
      type.tenant('zion'),
    ]);

    const result = await type.pull({
      select: { name: 'linkedView' },
      state: tenant.state,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: 'not-of-type',
        id: 'endpoint/linkedView',
      }),
    ]);
  });
});

describe('the pull of one internal role that grants no privilege', () => {
  const type = NAMED_TYPES['internal-roles'];

  const pull = async (objects: unknown[], select: unknown) => {
    const tenant = listingTenant(objects);
    return type.pull({ select, state: tenant.state });
  };

  it.each([
    ['its id', { id: 'id-bare' }],
    ['its name', { name: 'bare' }],
  ])(
    'by %s is a notice, and neither a file nor a missing role',
    async (_t, select) => {
      const result = await pull(
        [type.tenant('bare', { privileges: [] }), type.tenant('zion')],
        select
      );

      expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'id-bare',
          name: 'bare',
          message: 'it grants no privilege, so no file is written for it',
        },
      ]);
    }
  );

  it('says nothing of it when a role of the same name does grant some and is written', async () => {
    const result = await pull(
      [
        type.tenant('zion'),
        type.tenant('zion', { _id: 'id-other', privileges: [] }),
      ],
      { name: 'zion' }
    );

    expect(result.fileSet.files).toHaveLength(1);
    expect(result.findings).toEqual([]);
  });

  it('keeps the finding of a selected role whose name no file can have, and none of another', async () => {
    const objects = [
      type.tenant('..', { _id: 'id-dots' }),
      type.tenant('..', { _id: 'id-other-dots' }),
    ];

    const result = await pull(objects, { id: 'id-dots' });

    expect(result.findings).toEqual([
      expect.objectContaining({ kind: 'refused', id: 'id-dots', name: '..' }),
    ]);
  });
});

describe.each(NAMED_KEYS)('%s: a push that is given a selection', (key) => {
  const type = NAMED_TYPES[key];

  it.each(selections(type))(
    'by %s sends what the full push sends for the selected objects, and nothing else',
    async (_member, select, names) => {
      const full = await push(type, filesOf(type, names), undefined);

      const { outcomes, requests } = await push(type, filesOf(type), select);

      expect(requests).toEqual(full.requests);
      expect(outcomeData(outcomes)).toEqual(outcomeData(full.outcomes));
      expect(outcomes).toHaveLength(names.length);
    }
  );

  it('reads no text of an object that was not selected, and checks no file of it for what is wrong', async () => {
    const files = {
      ...type.files('zion'),
      ...type.files('matrix', type.folders ? reference(type, 'gone.js') : {}),
      ...type.files('noid', { _id: undefined }),
      ...type.files('wrongid', { _id: '../x' }),
      ...type.files('oracle', {}, 'twin'),
      ...type.files('oracle', {}, 'triplet'),
    };

    const { outcomes, asked, requests } = await push(type, files, {
      name: 'zion',
    });

    expect(outcomes).toEqual([{ id: type.idOf('zion') }]);
    expect(writesOf(requests)).toEqual([type.write('zion')]);
    // of the folder of another object the JSON is read, to know whose it is, and nothing else
    expect(
      asked.read.filter(
        (path) => !path.endsWith('.json') && !path.includes('/zion/')
      )
    ).toEqual([]);
  });

  it('of an object that no file holds is one outcome with an error that names what was selected, and nothing is sent', async () => {
    for (const [select, wanted] of [
      [{ id: type.idOf('oracle') }, type.idOf('oracle')],
      [{ name: 'oracle' }, 'oracle'],
    ] as const) {
      const { outcomes, requests } = await push(type, filesOf(type), select);

      expect(requests).toEqual([]);
      expect(outcomes).toHaveLength(1);
      expect(lastOf(outcomes)).toEqual(missing(type, wanted));
    }
  });

  it('by prefixes that no name starts with gives no outcome', async () => {
    const { outcomes, requests } = await push(type, filesOf(type), {
      prefixes: ['oracle'],
    });

    expect(outcomes).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('keeps the failure of a file that is not JSON next to the selected object, which is written (the email templates leave that folder alone)', async () => {
    const files = {
      ...type.files('zion'),
      [type.jsonPath('broken')]: '{ not json',
    };

    const { outcomes, requests } = await push(type, files, { name: 'zion' });

    expect(writesOf(requests)).toEqual([type.write('zion')]);
    expect(outcomes).toHaveLength(2);
    const broken = outcomes.find((outcome) => outcome.id !== type.idOf('zion'));
    if (key === 'email-templates') {
      // the whole list: a folder that is left alone must not move the outcome of the template that was written
      expect(outcomes).toEqual([
        {
          id: type.jsonPath('broken'),
          skipped:
            'the folder cannot be used, and the email template that was selected is in another folder, so this one is left alone',
        },
        { id: type.idOf('zion') },
      ]);
    } else {
      expect(broken?.id).toBe(type.jsonPath('broken'));
      expect(broken?.error).toBeDefined();
    }
  });

  it('keeps the failure of a file that is not JSON when nothing holds the selected object, and says that nothing does', async () => {
    const files = {
      ...type.files('matrix'),
      [type.jsonPath('broken')]: '{ not json',
    };

    const { outcomes, requests } = await push(type, files, { name: 'zion' });

    expect(requests).toEqual([]);
    expect(outcomes).toHaveLength(2);
    expect(outcomes[0].id).toBe(type.jsonPath('broken'));
    expect(outcomes[0].error).toBeDefined();
    expect(lastOf(outcomes)).toEqual(missing(type, 'zion'));
  });

  it('matches the object that a file holds once its placeholders are filled, and fails a selected file that has one without a value', async () => {
    const filled = await push(
      type,
      type.files('zion', { note: '${ZION_NOTE}' }),
      { name: 'zion' },
      { ZION_NOTE: 'filled' }
    );
    expect(filled.outcomes).toEqual([{ id: type.idOf('zion') }]);
    expect(writesOf(filled.requests)).toEqual([type.write('zion')]);

    const unfilled = await push(
      type,
      type.files('zion', { note: '${ZION_MISSING}' }),
      { name: 'zion' }
    );
    expect(unfilled.requests).toEqual([]);
    expect(errorText(unfilled.outcomes[0])).toContain('ZION_MISSING');
    // a list type tells from the text as it is written that the file is the selected one; the JSON of a folder that cannot be
    // filled holds no object, so the push says as well that no folder holds the selected one
    expect(unfilled.outcomes).toHaveLength(type.folders ? 2 : 1);
  });

  it('fails a selected object for two files that hold its id: the later one is refused (both, for the email templates)', async () => {
    const files = {
      ...type.files('zion'),
      ...type.files('zion', {}, 'zion-again'),
    };

    const { outcomes, requests } = await push(type, files, {
      id: type.idOf('zion'),
    });

    const failed = outcomes.filter((outcome) => outcome.error);
    if (key === 'email-templates') {
      expect(requests).toEqual([]);
      expect(failed).toHaveLength(2);
      for (const [at, other] of [
        ['zion', 'zion-again'],
        ['zion-again', 'zion'],
      ]) {
        expect(failed.map(errorText).join()).toContain(
          `The file ${type.jsonPath(at)} holds the same _id as the file ${type.jsonPath(other)}.`
        );
      }
    } else {
      expect(writesOf(requests)).toEqual([type.write('zion')]);
      expect(failed).toHaveLength(1);
    }
  });

  if (key === 'email-templates') {
    it('says of a folder that is left alone that no folder of the selected template can be used, when every one was refused', async () => {
      const { outcomes, requests } = await push(
        type,
        {
          ...type.files('zion'),
          ...type.files('zion', {}, 'zion-again'),
          [type.jsonPath('broken')]: '{ not json',
        },
        { id: type.idOf('zion') }
      );

      expect(requests).toEqual([]);
      expect(outcomes).toHaveLength(3);
      expect(outcomes[0]).toEqual({
        id: type.jsonPath('broken'),
        skipped:
          'the folder cannot be used, and the folder of the email template that was selected cannot be used either, so this one is left alone',
      });
      expect(outcomes.slice(1).every((outcome) => outcome.error)).toBe(true);
    });

    it('writes a template once for a reader that lists its folder twice', async () => {
      const tenant = listingTenant();
      const inner = readerOf(filesOf(type));

      const outcomes = await type.push({
        reader: {
          readFile: (path) => inner.readFile(path),
          async listDirectory(path) {
            const entries = await inner.listDirectory(path);
            return entries && [...entries, ...entries];
          },
        },
        select: { name: 'zion' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: type.idOf('zion') }]);
      expect(writesOf(tenant.requests())).toEqual([type.write('zion')]);
    });
  }

  it('gives no outcome but the one of a selected object that is missing for a folder that is not there', async () => {
    const { outcomes, requests } = await push(type, {}, { name: 'zion' });

    expect(requests).toEqual([]);
    expect(outcomes).toHaveLength(1);
    expect(lastOf(outcomes)).toEqual(missing(type, 'zion'));
  });

  it.each(HOSTILE_SELECTIONS)(
    'throws for %s before it lists or reads anything',
    async (_label, make) => {
      const tenant = listingTenant();
      const { reader, asked } = countingReader(filesOf(type));

      const failure = await type
        .push({ reader, select: make(), state: tenant.state })
        .then(
          () => undefined,
          (error: Error) => error
        );

      expect(failure).toBeDefined();
      expect(everythingOf(failure)).not.toContain(CALLER_SECRET);
      expect(asked).toEqual({ read: [], listed: [] });
      expect(tenant.requests()).toEqual([]);
    }
  );

  it.each(ODD_BUT_FINE_SELECTIONS)('takes %s', async (_label, make) => {
    await expect(push(type, filesOf(type), make())).resolves.toBeDefined();
  });

  it('is not moved by a `select` on `Object.prototype`', async () => {
    const full = await push(type, filesOf(type), undefined);
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    prototype.select = { id: type.idOf('zion') };
    try {
      const polluted = await push(type, filesOf(type), undefined);

      expect(polluted.requests).toEqual(full.requests);
    } finally {
      delete prototype.select;
    }
  });
});

// the script of a custom node is the file that is named like its folder, whatever its reference says
describe.each(FOLDERED.filter((key) => key !== 'custom-nodes'))(
  '%s: the references of a folder, in a push that is given a selection',
  (key) => {
    const type = NAMED_TYPES[key];

    it.each(['missing.js', '../../outside.js', '/outside.js'])(
      'refuses a selected object whose reference is %s, and sends nothing for it',
      async (file) => {
        const { outcomes, asked, requests } = await push(
          type,
          {
            ...type.files('zion', reference(type, file)),
            'outside.js': 'outside\n',
          },
          { name: 'zion' }
        );

        expect(requests).toEqual([]);
        expect(outcomes).toHaveLength(1);
        expect(outcomes[0].error).toBeDefined();
        expect(asked.read).not.toContain('outside.js');
        expect(asked.read.every((path) => path.startsWith(type.folder))).toBe(
          true
        );
      }
    );
  }
);

describe.each(FOLDERED)(
  '%s: a folder without its JSON, in a push that is given a selection',
  (key) => {
    const type = NAMED_TYPES[key];

    it('is treated as in a push of every object, also next to the selected one', async () => {
      const files = {
        ...type.files('zion'),
        [`${type.folder}/nojson/notes.txt`]: 'no json\n',
      };

      const { outcomes } = await push(type, files, { name: 'zion' });
      const all = await push(type, files, undefined);

      // a folder of the schedules that holds no JSON is no schedule; for every other type it is a failure
      expect(outcomeData(outcomes)).toEqual(outcomeData(all.outcomes));
      expect(outcomes).toHaveLength(key === 'schedules' ? 1 : 2);
    });
  }
);

describe.each(['locales', 'internal-roles'])(
  '%s: a file that cannot be filled, in a push that is given a selection',
  (key) => {
    const type = NAMED_TYPES[key];

    it('is left out when its text as it is written is another object, and is a failure when it is not JSON as it is written', async () => {
      const other = await push(
        type,
        {
          ...type.files('zion'),
          ...type.files('matrix', { note: '${ZION_MISSING}' }),
        },
        { name: 'zion' }
      );
      expect(other.outcomes).toEqual([{ id: type.idOf('zion') }]);

      const unquoted = await push(
        type,
        {
          ...type.files('zion'),
          [type.jsonPath('matrix')]: '{ "note": ${ZION_MISSING} }',
        },
        { name: 'zion' }
      );
      expect(unquoted.outcomes).toHaveLength(2);
      expect(unquoted.outcomes.filter((outcome) => outcome.error)).toHaveLength(
        1
      );
    });

    it('takes a number for a file of no locale, and for a role a file that cannot be used', async () => {
      const { outcomes } = await push(
        type,
        { ...type.files('zion'), [type.jsonPath('number')]: '5\n' },
        { name: 'zion' }
      );

      expect(outcomes.filter((outcome) => outcome.error)).toHaveLength(
        key === 'locales' ? 0 : 1
      );
    });
  }
);

describe('the facade', () => {
  it('passes the selection of a pull and of a push to each type', async () => {
    const tenant = listingTenant([
      NAMED_TYPES.locales.tenant('zion'),
      NAMED_TYPES.locales.tenant('matrix'),
    ]);
    const library = FrodoLib({ host: tenant.state.getHost() });
    const { state } = library;
    state.setDeploymentType('cloud');
    state.setUseBearerTokenForAmApis(true);
    state.setBearerTokenMeta(tenant.state.getBearerTokenMeta());
    for (const run of [
      () => library.authn.node.pullCustomNodesConfig({ id: 'x' }),
      () => library.idm.config.pullEndpointsConfig({ id: 'x' }),
      () => library.idm.config.pullSchedulesConfig({ id: 'x' }),
      () => library.idm.config.pullLocalesConfig({ id: 'x' }),
      () => library.role.pullInternalRolesConfig({ id: 'x' }),
    ]) {
      await expect(run()).resolves.toEqual({
        fileSet: { files: [], ownedFolders: [] },
        findings: [expect.objectContaining({ id: 'x' })],
      });
    }
    const empty = readerOf({});
    for (const run of [
      () => library.authn.node.pushCustomNodesConfig(empty, { id: 'x' }),
      () => library.idm.config.pushEndpointsConfig(empty, { id: 'x' }),
      () => library.idm.config.pushSchedulesConfig(empty, { id: 'x' }),
      () => library.idm.config.pushLocalesConfig(empty, { id: 'x' }),
      () => library.role.pushInternalRolesConfig(empty, { id: 'x' }),
      () => library.email.template.pushEmailTemplatesConfig(empty, { id: 'x' }),
    ]) {
      await expect(run()).resolves.toEqual([
        { id: 'x', error: expect.anything() },
      ]);
    }
  });
});
