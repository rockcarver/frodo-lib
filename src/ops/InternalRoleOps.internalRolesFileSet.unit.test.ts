/**
 * Run tests
 *
 *        npm run test:only -- src/ops/InternalRoleOps.internalRolesFileSet
 *
 * What is true of the internal roles that grant privileges (the objects of `internal/role`, one file for each in the folder
 * `internal-roles`) as a file set, and of nothing else. What every type with a list of objects has (the golden folder, the check
 * of an id, the findings, the names of the files and their order, the merge, the pull, the push, the round trip of the texts that
 * hold `${`, the facade) is tested for each of them in the shared suite, `ConfigTypeRegistry.lists.unit.test.ts`, which has a
 * row for this type. Here:
 *
 * - The file of a role is named after its name and not after its id (the id is a uuid or a word such as `openidm-admin`), so the
 *   engine is told the names of the roles that it is given; two roles with one name are a collision, as two ids that would have
 *   one file name are for the locales. The name of a file is what the command line writes today, but for a name that holds a
 *   character of a path, which the command line made a folder of and which is now written with `%XX`.
 * - Only the roles that grant privileges are written. A role that holds an id and no privileges is left out, and it is no
 *   finding: it grants nothing, and the command line never wrote it. An entry that holds no id is a finding like any other.
 * - The push writes what `importInternalRoles` writes, and the command line sends today: one PUT of `internal/role/<id>` for
 *   each file, without `_rev` and `_provider`, and without a list of temporal constraints that is empty. The write does not fill a
 *   `${NAME}` that the state holds once more.
 * - The pull sends the request of `readInternalRoles`, one for each page of the list, and its errors are the errors of that read.
 * - The descriptor says what the type is: the first type that is not static, so its `importOrder` follows the rule of its own, and
 *   its module holds the block that the pattern says.
 *
 * Hermetic: made-up data, no tenant, no recording; the one folder that is written is a temporary folder that the test removes.
 * The sample host is `https://openam-matrix.example.com/am`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  answer,
  chainOf,
  newState,
  readerOf,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import { sourceText } from '../test/utils/SourceText';
import { readJsonFile } from '../utils/ExportImportUtils';
import { createMemoryFileSetReader } from '../utils/FileSetUtils';
import { FrodoError } from './FrodoError';
import {
  importInternalRoles,
  internalRolesConfigType,
  mergeInternalRolesConfig,
  pullInternalRolesConfig,
  pushInternalRolesConfig,
  readInternalRoles,
  splitInternalRolesConfig,
  type InternalRoleSkeleton,
} from './InternalRoleOps';

afterEach(restoreAdapter);

const GOLDEN = fileURLToPath(
  new URL('../test/golden/internal-roles', import.meta.url)
);
const FOLDER = 'internal-roles';
const IDM_URL = 'https://openam-matrix.example.com/openidm';
const LIST_URL = `${IDM_URL}/internal/role?_queryFilter=true&_pageSize=1000&_fields=condition,description,name,privileges,temporalConstraints`;

/** The roles as the tenant answers with them: four roles, one of them without privileges. */
const roles = (): Record<string, unknown>[] =>
  JSON.parse(readFileSync(join(GOLDEN, 'entities.json'), 'utf8'));

/** The text of a golden file, by its name. */
const goldenText = (name: string): string =>
  readFileSync(join(GOLDEN, 'files', FOLDER, name), 'utf8');

/** The three golden files, by path. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    [
      'Auditors%3A 1%2FQ.json',
      'openidm-sample-admin.json',
      'sample-reviewer.json',
    ].map((name) => [`${FOLDER}/${name}`, goldenText(name)])
  );

/** The ids of the three roles that are written, in the order of the ids. */
const GOLDEN_IDS = [
  '6b1c2d3e-4f50-4a61-8b72-9c83d0e1f2a3',
  'a3d5f7b9-1c2e-4a60-8f12-3e5d7b9a1c4e',
  'openidm-sample-admin',
];

/** The privilege of a made-up role. */
const PRIVILEGE = {
  accessFlags: [],
  actions: [],
  name: 'Sample privilege',
  path: 'managed/alpha_user',
  permissions: ['VIEW'],
};

/** A role with an id and a name, and one privilege. */
const role = (
  id: unknown,
  name: unknown = id,
  more: Record<string, unknown> = {}
): Record<string, unknown> => ({
  _id: id,
  name,
  privileges: [PRIVILEGE],
  ...more,
});

/** The messages of an error and of every error in it, one text. */
const messagesOf = (error: unknown): string =>
  chainOf(error)
    .map((e) => (e as Error).message)
    .join(' | ');

/** The paths of the files of a split. */
const pathsOf = (given: unknown[]): string[] =>
  splitInternalRolesConfig(given).fileSet.files.map((file) => file.path);

describe('splitInternalRolesConfig', () => {
  it('gives the golden file set: a file for each role that grants privileges, named after its name, and the folder owned', () => {
    const result = splitInternalRolesConfig(roles());

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      `${FOLDER}/Auditors%3A 1%2FQ.json`,
      `${FOLDER}/openidm-sample-admin.json`,
      `${FOLDER}/sample-reviewer.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('keeps the id of a role in its file, which is the only place that a push reads it from, and the name beside it', () => {
    const written = JSON.parse(goldenText('sample-reviewer.json'));

    expect(written._id).toBe('6b1c2d3e-4f50-4a61-8b72-9c83d0e1f2a3');
    expect(written.name).toBe('sample-reviewer');
    expect(written._rev).toBe('721f6d39-2996-4790-bc93-5df2012facff-12');
  });

  describe('a role that grants no privileges', () => {
    it.each([
      ['an empty list', { privileges: [] }],
      ['no list', {}],
      ['null', { privileges: null }],
      ['a text', { privileges: 'VIEW' }],
      ['an object', { privileges: { path: 'x' } }],
    ])(
      'is left out when its privileges are %s, and it is no finding: it grants nothing',
      (_name, privileges) => {
        const result = splitInternalRolesConfig([
          { _id: 'quiet', name: 'quiet', ...privileges },
          role('loud'),
        ]);

        expect(result.fileSet.files.map((file) => file.path)).toEqual([
          `${FOLDER}/loud.json`,
        ]);
        expect(result.findings).toEqual([]);
      }
    );

    it('is left out whatever its id and name are: a role that grants nothing is not looked at any further', () => {
      const result = splitInternalRolesConfig([
        { _id: 'a/b', name: '..', privileges: [] },
        { _id: '${x}', privileges: [] },
      ]);

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([]);
    });

    it('is a finding when the entry holds no id that is a text, as any entry is: nothing that cannot be told is dropped silently', () => {
      const result = splitInternalRolesConfig([
        { name: 'no id' },
        { _id: 5, privileges: [] },
        { _id: '', privileges: [] },
        null,
      ]);

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map((finding) => finding.kind)).toEqual([
        'unreadable',
        'unreadable',
        'unreadable',
        'unreadable',
      ]);
    });

    it('owns the folder when no role grants privileges: a clean removes the files of the roles that are gone', () => {
      expect(
        splitInternalRolesConfig([{ _id: 'quiet', privileges: [] }])
      ).toEqual({
        fileSet: { files: [], ownedFolders: [FOLDER] },
        findings: [],
      });
    });
  });

  describe('the name of a file is the name of the role', () => {
    it.each([
      ['test-internal-role', 'test-internal-role'],
      ['a b', 'a b'],
      ['Role:1', 'Role:1'],
      ['é', 'é'],
      ['..foo', '..foo'],
      ['a/b', 'a%2Fb'],
      ['a\\b', 'a%5Cb'],
      ['ABC:x', 'ABC%3Ax'],
    ])('names the file of the role %j %s', (name, file) => {
      expect(pathsOf([role('some-id', name)])).toEqual([
        `${FOLDER}/${file}.json`,
      ]);
    });

    it('shortens a name that does not fit in a file name and ends it with a checksum, and keeps the whole name in the file', () => {
      const name = 'a'.repeat(300);

      const result = splitInternalRolesConfig([role('some-id', name)]);

      expect(result.findings).toEqual([]);
      expect(pathsOf([role('some-id', name)])).toEqual([
        `${FOLDER}/${'a'.repeat(241)}~e8722168.json`,
      ]);
      expect(JSON.parse(result.fileSet.files[0].content).name).toBe(name);
    });

    it('does not depend on the id: two ids and two names give two files, and the same name for the same id gives the same file', () => {
      expect(pathsOf([role('id-1', 'one'), role('id-2', 'two')])).toEqual([
        `${FOLDER}/one.json`,
        `${FOLDER}/two.json`,
      ]);
    });

    it.each([
      ['no name', undefined],
      ['a name that is a number', 5],
      ['a name that is null', null],
      ['an empty name', ''],
      ['the name `.`', '.'],
      ['the name `..`', '..'],
    ])(
      'is a `refused` finding with the id and no file, for %s, and the other roles are written',
      (_name, name) => {
        const result = splitInternalRolesConfig([
          // a role with no name has no `name` key (a default of the helper would give it the name of its id)
          name === undefined
            ? { _id: 'bad-id', privileges: [PRIVILEGE] }
            : role('bad-id', name),
          role('good-id', 'good'),
        ]);

        expect(result.fileSet.files.map((file) => file.path)).toEqual([
          `${FOLDER}/good.json`,
        ]);
        expect(result.findings).toEqual([
          { kind: 'refused', id: 'bad-id', message: expect.any(String) },
        ]);
        // the finding is about the name, which is what is wrong, and not about the id, which is fine
        expect(result.findings[0].message).toContain('its name');
        expect(result.findings[0].message).not.toContain('its id');
      }
    );

    it.each(['a/b', '${x}', '..', 'x?y'])(
      'says the reason about the id %j, and not the one about the name, when both are wrong',
      (id) => {
        const result = splitInternalRolesConfig([role(id, '..')]);

        expect(result.findings).toHaveLength(1);
        expect(result.findings[0].message).toContain('its id');
        expect(result.findings[0].message).not.toContain('its name');
      }
    );

    it('keeps the findings in the order of the engine when a name is wrong too: the entries without an id first, then the others by id', () => {
      const result = splitInternalRolesConfig([
        role('m-id', ''),
        {},
        role('a-id', 'x'),
        role('z/id', 'z'),
        role('b-id', '..'),
        role('a-id', 'x2'),
      ]);

      expect(
        result.findings.map((finding) => [finding.kind, finding.id])
      ).toEqual([
        ['unreadable', undefined],
        ['collision', 'a-id'],
        ['refused', 'b-id'],
        ['refused', 'm-id'],
        ['refused', 'z/id'],
      ]);
    });

    it('is a `collision` for two roles with one name, whatever order the tenant answers in: the role whose id sorts first keeps the name', () => {
      for (const answered of [
        [role('b-id', 'same'), role('a-id', 'same')],
        [role('a-id', 'same'), role('b-id', 'same')],
      ]) {
        const result = splitInternalRolesConfig(answered);

        expect(JSON.parse(result.fileSet.files[0].content)._id).toBe('a-id');
        expect(result.fileSet.files).toHaveLength(1);
        expect(result.findings).toEqual([
          {
            kind: 'collision',
            id: 'b-id',
            firstId: 'a-id',
            message: expect.any(String),
          },
        ]);
      }
    });

    it('is a `collision` for two names that a file system takes for one (case, Unicode form)', () => {
      const result = splitInternalRolesConfig([
        role('id-1', 'Reviewer'),
        role('id-2', 'reviewer'),
      ]);

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toMatchObject({
        kind: 'collision',
        id: 'id-2',
        firstId: 'id-1',
      });
    });

    it('takes the name of the first of two entries that hold one id', () => {
      const result = splitInternalRolesConfig([
        role('same-id', 'first'),
        role('same-id', 'second'),
      ]);

      expect(result.fileSet.files.map((file) => file.path)).toEqual([
        `${FOLDER}/first.json`,
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'collision',
          id: 'same-id',
          firstId: 'same-id',
          message: expect.any(String),
        },
      ]);
    });

    it('does not write a role whose id is not one name, whatever its name is', () => {
      const result = splitInternalRolesConfig([
        role('../managed/alpha_user', 'harmless'),
        role('fine', 'fine'),
      ]);

      expect(result.fileSet.files.map((file) => file.path)).toEqual([
        `${FOLDER}/fine.json`,
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'refused',
          id: '../managed/alpha_user',
          message: expect.any(String),
        },
      ]);
    });
  });

  it('keeps an empty list of temporal constraints in the file, as the tenant has it: it is the write that leaves it out', () => {
    const [file] = splitInternalRolesConfig([
      role('x', 'x', { temporalConstraints: [] }),
    ]).fileSet.files;

    expect(JSON.parse(file.content).temporalConstraints).toEqual([]);
  });

  it('does not change what it is given, and shares nothing with it', () => {
    const given = roles();
    const before = JSON.stringify(given);

    const result = splitInternalRolesConfig(given);
    (given[0].privileges as { name: string }[])[0].name = 'changed';

    expect(JSON.stringify(roles())).toBe(before);
    expect(
      result.fileSet.files.map((file) => file.content).join('')
    ).not.toContain('changed');
  });
});

describe('mergeInternalRolesConfig', () => {
  it('reads the files of the golden folder: the id is the `_id` of each file, a uuid or a word, and not the name of the file', async () => {
    const reads = await mergeInternalRolesConfig({
      reader: readerOf(goldenFiles()),
      state: newState(),
    });

    expect(reads.map((read) => read.id)).toEqual([
      'a3d5f7b9-1c2e-4a60-8f12-3e5d7b9a1c4e',
      'openidm-sample-admin',
      '6b1c2d3e-4f50-4a61-8b72-9c83d0e1f2a3',
    ]);
    expect(reads.map((read) => read.path)).toEqual(Object.keys(goldenFiles()));
    expect(reads.every((read) => read.error === undefined)).toBe(true);
  });

  it('puts the escaped `${` of a text back as text', async () => {
    const reads = await mergeInternalRolesConfig({
      reader: readerOf(goldenFiles()),
      state: newState(),
    });

    expect(
      reads.find((read) => read.id === '6b1c2d3e-4f50-4a61-8b72-9c83d0e1f2a3')
        ?.object?.description
    ).toBe('Rôle d’exemple pour ${sampleTeam}');
  });
});

describe('pullInternalRolesConfig', () => {
  it('sends the request of `readInternalRoles`: one GET of the list of the roles, with the fields that a role has', async () => {
    const reference = answer({ data: { result: roles() } });
    await readInternalRoles({ state: newState() });
    const expected = seen(reference);

    const requests = answer({ data: { result: roles() } });
    await pullInternalRolesConfig({ state: newState() });

    expect(seen(requests)).toEqual(expected);
    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual([{ method: 'GET', url: LIST_URL, data: undefined }]);
  });

  it('reads every page of the list, with the cookie of the one before, as `readInternalRoles` does, and splits all of them', async () => {
    const [first, second, third, fourth] = roles();
    const requests = answer(
      { data: { result: [first, second], pagedResultsCookie: 'next-page' } },
      { data: { result: [third, fourth], pagedResultsCookie: null } }
    );

    const { fileSet, findings } = await pullInternalRolesConfig({
      state: newState(),
    });

    expect(seen(requests).map(({ url }) => url)).toEqual([
      LIST_URL,
      `${LIST_URL}&_pagedResultsCookie=next-page`,
    ]);
    expect(findings).toEqual([]);
    expect(fileSet.files).toHaveLength(3);
  });

  it('rejects, and gives no file set, when a page carries the cookie of the request: the list cannot be read to its end', async () => {
    answer({ data: { result: [], pagedResultsCookie: 'stuck' } });

    const error = await pullInternalRolesConfig({ state: newState() }).catch(
      (e) => e
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect(messagesOf(error)).toContain('same paged results cookie');
  });

  it.each([
    ['no `result`', {}],
    ['a `result` that is null', { result: null }],
    ['a text instead of the page', '<html>sample</html>'],
  ])(
    'gives a finding and no file when the answer holds no list: %s',
    async (_name, data) => {
      answer({ data });

      const result = await pullInternalRolesConfig({ state: newState() });

      // a consumer that finds a finding does not clean the folder, so the files of the roles that it holds are not removed
      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map((finding) => finding.kind)).toEqual([
        'unreadable',
      ]);
    }
  );

  it('does not write a role that grants nothing: the pull of a tenant with the golden roles gives three files and no finding', async () => {
    answer({ data: { result: roles() } });

    const result = await pullInternalRolesConfig({ state: newState() });

    expect(result.fileSet.files).toHaveLength(3);
    expect(result.findings).toEqual([]);
  });
});

describe('pushInternalRolesConfig', () => {
  const golden = () => readerOf(goldenFiles());
  const bodies = (requests: Parameters<typeof seen>[0]) =>
    seen(requests).map(({ data }) => JSON.parse(String(data)));

  it('sends one PUT of `internal/role/<id>` for each file, in the order of the ids, and gives one outcome for each', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushInternalRolesConfig({
      reader: golden(),
      state: newState(),
    });

    expect(outcomes).toEqual(GOLDEN_IDS.map((id) => ({ id })));
    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      GOLDEN_IDS.map((id) => `PUT ${IDM_URL}/internal/role/${id}`)
    );
  });

  it('leaves `_rev` out of the body, and a list of temporal constraints that is empty, and keeps the rest of the file', async () => {
    const requests = answer({ data: {} });

    await pushInternalRolesConfig({ reader: golden(), state: newState() });

    const [reviewer, auditors, admin] = [
      bodies(requests)[0],
      bodies(requests)[1],
      bodies(requests)[2],
    ];
    expect(reviewer._rev).toBeUndefined();
    expect(reviewer.temporalConstraints).toEqual([
      { duration: '2026-01-01T00:00:00.000Z/2100-01-01T00:00:00.000Z' },
    ]);
    expect(reviewer.privileges[0].name).toBe('Utilisateurs d’exemple');
    expect(reviewer.description).toBe('Rôle d’exemple pour ${sampleTeam}');
    expect(auditors._rev).toBeUndefined();
    expect(Object.keys(auditors)).not.toContain('temporalConstraints');
    expect(auditors.condition).toBe('/alpha/groups/sample-auditors');
    expect(admin.condition).toBeNull();
    expect(Object.keys(admin)).not.toContain('temporalConstraints');
  });

  it('leaves `_provider` out of the body too', async () => {
    const requests = answer({ data: {} });

    await pushInternalRolesConfig({
      reader: readerOf({
        [`${FOLDER}/x.json`]: JSON.stringify(
          role('x', 'x', { _provider: 'sample-provider', _rev: '1-a' })
        ),
      }),
      state: newState(),
    });

    expect(Object.keys(bodies(requests)[0]).sort()).toEqual([
      '_id',
      'name',
      'privileges',
    ]);
  });

  it('sends the requests that `importInternalRoles` makes after the command line has read the files', async () => {
    const state = newState();
    const importData = {
      internalRole: Object.fromEntries(
        Object.keys(goldenFiles())
          .map((path) => path.slice(FOLDER.length + 1))
          .map((name) => {
            const read = readJsonFile({
              filePath: join(GOLDEN, 'files', FOLDER, name),
              state,
            }) as InternalRoleSkeleton;
            return [read._id, read];
          })
      ),
    };
    const reference = answer({ data: {} });
    await importInternalRoles({ importData, state });
    const expected = seen(reference);
    expect(expected).toHaveLength(3);

    const requests = answer({ data: {} });
    await pushInternalRolesConfig({ reader: golden(), state: newState() });

    expect(
      seen(requests).map(({ method, url, data }) => ({ method, url, data }))
    ).toEqual(
      [...expected]
        // the command line sent them in the order of the files, which here is the order of the names and not of the ids
        .sort((a, b) => a.url.localeCompare(b.url))
        .map(({ method, url, data }) => ({ method, url, data }))
    );
  });

  it('does not fill a `${NAME}` that the state holds once more: the write sends the text as the file holds it', async () => {
    const state = newState();
    state.setEnv('sampleTeam', 'Ada');
    const requests = answer({ data: {} });

    await pushInternalRolesConfig({ reader: golden(), state });

    expect(bodies(requests)[0].description).toBe(
      'Rôle d’exemple pour ${sampleTeam}'
    );
  });

  it('writes each role on its own: one that the tenant refuses is the error of its outcome, and the id is in its message', async () => {
    answer(
      { data: {} },
      { status: 403, data: { code: 403, message: 'sample refusal' } },
      { data: {} }
    );

    const outcomes = await pushInternalRolesConfig({
      reader: golden(),
      state: newState(),
    });

    expect(outcomes.map((outcome) => outcome.error === undefined)).toEqual([
      true,
      false,
      true,
    ]);
    expect(messagesOf(outcomes[1].error)).toContain(GOLDEN_IDS[1]);
    expect(
      chainOf(outcomes[1].error).some(
        (cause) =>
          (cause as { response?: { status?: number } }).response?.status === 403
      )
    ).toBe(true);
  });

  it('refuses a file whose `_id` holds a `;` (no request for it) and pushes the other files, while the split still writes a file for such a role', async () => {
    const requests = answer({ data: {} });

    const outcomes = await pushInternalRolesConfig({
      reader: readerOf({
        [`${FOLDER}/a-good-one.json`]: JSON.stringify(role('a-good-one')),
        [`${FOLDER}/a-semicolon.json`]: JSON.stringify(
          role('a;b', 'a-semicolon')
        ),
      }),
      state: newState(),
    });

    expect(seen(requests).map(({ method, url }) => `${method} ${url}`)).toEqual(
      [`PUT ${IDM_URL}/internal/role/a-good-one`]
    );
    expect(outcomes.map((outcome) => outcome.error === undefined)).toEqual([
      true,
      false,
    ]);
    expect(messagesOf(outcomes[1].error)).toContain('is not one name');
    // the pull decides with the rule of a file name and of one segment, which lets a `;` through: the two do not round-trip
    expect(pathsOf([role('a;b', 'a-semicolon')])).toEqual([
      `${FOLDER}/a-semicolon.json`,
    ]);
  });

  it('does not change the files that it is given: a second push sends the same bodies', async () => {
    const reader = golden();
    const first = answer({ data: {} });
    await pushInternalRolesConfig({ reader, state: newState() });
    const second = answer({ data: {} });

    await pushInternalRolesConfig({ reader, state: newState() });

    expect(bodies(second)).toEqual(bodies(first));
  });

  it('pushes what a pull gave: the roles come back as they were, but for `_rev`', async () => {
    answer({ data: { result: roles() } });
    const { fileSet } = await pullInternalRolesConfig({ state: newState() });
    const requests = answer({ data: {} });

    const outcomes = await pushInternalRolesConfig({
      reader: createMemoryFileSetReader(fileSet),
      state: newState(),
    });

    expect(outcomes.map((outcome) => outcome.id)).toEqual(GOLDEN_IDS);
    const had = roles()
      .filter((r) => (r.privileges as unknown[]).length > 0)
      .map(({ _rev, ...rest }) => {
        void _rev;
        const body = { ...rest } as Record<string, unknown>;
        if ((body.temporalConstraints as unknown[]).length === 0) {
          delete body.temporalConstraints;
        }
        return body;
      })
      .sort((a, b) => String(a._id).localeCompare(String(b._id)));
    expect(
      bodies(requests).sort((a, b) =>
        String(a._id).localeCompare(String(b._id))
      )
    ).toEqual(had);
  });
});

describe('the descriptor of the type', () => {
  it('names the pull and the push as they are', () => {
    expect(internalRolesConfigType.pull).toBe(pullInternalRolesConfig);
    expect(internalRolesConfigType.push).toBe(pushInternalRolesConfig);
  });

  it('says what the type is: not static, the place in the full pull, and an `importOrder` of 1000 and the `exportOrder`, and no volume', () => {
    expect(internalRolesConfigType).toEqual({
      key: 'internal-roles',
      scope: 'global',
      isStatic: false,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 120,
      importOrder: 1120,
      pull: pullInternalRolesConfig,
      push: pushInternalRolesConfig,
      secrets: 'pending',
    });
    expect(internalRolesConfigType.importOrder).toBe(
      1000 + internalRolesConfigType.exportOrder
    );
    expect(Object.keys(internalRolesConfigType)).not.toContain('volume');
  });
});

describe('the module stays as the pattern says', () => {
  const block = (): string => {
    const text = sourceText('ops/InternalRoleOps.ts');
    return text.slice(text.indexOf('// ── The internal roles as a file set '));
  };

  it('has a block for the file set that takes no result callback, prints nothing and reads no file', () => {
    expect(block().length).toBeGreaterThan(1000);
    expect(block()).not.toMatch(
      /resultCallback|leftOutCallback|printMessage|verboseMessage|console\.|from 'fs'|from 'node:/
    );
  });
});
