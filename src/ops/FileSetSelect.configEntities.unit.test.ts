/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.configEntities
 *
 * The selection of one object, or of some, in the pull and the push of the organization privileges, the secret mappings, the
 * remote proxies, the connector definitions, the connector mappings and the managed objects:
 *
 * - A pull sends the requests of the pull of every object and keeps what is about the selected ones: their files, byte for byte
 *   as the full pull writes them, and their findings. It owns no folder. An object that the tenant does not have is a finding.
 * - A push uses the files of the selected objects only: nothing is read beyond the JSON of another one, and nothing is sent for
 *   it, whatever is wrong with it. A file that cannot be read is left alone when a selected one was found, two selected files of
 *   one id are both refused, and a selected object that nothing holds is one outcome with an error.
 * - A selection that is refused does nothing at all, and no selection is combined with the replacement of a configuration.
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { FrodoLib } from '../lib/FrodoLib';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  CONFIG_LIST_KEYS,
  CONFIG_LIST_TYPES,
  type ConfigListType,
} from '../test/utils/ConfigListsKit';
import {
  chainOf,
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
import { jsonText, outcomeData } from '../test/utils/NamedListsKit';
import { type FileSetReader } from '../utils/FileSetUtils';
import {
  pullOrgPrivilegesConfig,
  pushOrgPrivilegesConfig,
} from './IdmConfigOps';
import {
  pullManagedObjectsConfig,
  pushManagedObjectsConfig,
} from './ManagedObjectSchemaOps';
import {
  pullConnectorMappingsConfig,
  pushConnectorMappingsConfig,
} from './MappingOps';
import { type ObjectSelector, type PushOutcome } from './OpsTypes';
import {
  pullSecretMappingsConfig,
  pushSecretMappingsConfig,
} from './SecretStoreOps';

afterEach(restoreAdapter);

const NAMES = ['zion', 'zion-two', 'matrix'];

const filesOf = (type: ConfigListType, names = NAMES): Record<string, string> =>
  Object.assign({}, ...names.map((name) => type.files(name)));

/** The three members of a selection, each as it names the object `zion` (and, for the prefixes, the two that start so). */
const selections = (
  type: ConfigListType
): [string, ObjectSelector, string[]][] => [
  ['id', { id: type.idOf('zion') }, ['zion']],
  ['name', { name: type.nameOf('zion') }, ['zion']],
  ['prefixes', { prefixes: ['zio', 'nothing'] }, ['zion', 'zion-two']],
];

/** The id that an outcome has for the object called `name`. */
const outcomeIdOf = (type: ConfigListType, name: string): string =>
  type.key === 'secret-mappings' ? `alpha/${name}` : type.idOf(name);

/** The words for the things that hold one object of a type. */
const holderOf = (type: ConfigListType): string =>
  type.folders ? 'folder' : 'file';

const NOUNS: Record<string, string> = {
  'org-privileges': 'organization privileges configuration',
  'secret-mappings': 'secret mapping',
  'remote-proxies': 'remote proxy',
  'connector-definitions': 'connector definition',
  'connector-mappings': 'connector mapping',
  'managed-objects': 'managed object type',
};

/** The message of the outcome of a selected object that nothing holds. */
const missingWords = (type: ConfigListType): string =>
  type.key === 'secret-mappings'
    ? 'No file of the realm holds the object that was selected.'
    : `No ${holderOf(type)} of the folder ${type.folder} holds the ${NOUNS[type.key]} that was selected.`;

/** The id of the outcome of a selected object that nothing holds: what was asked for, or the realm for a type by realm. */
const missingId = (type: ConfigListType, wanted: string): string =>
  type.key === 'secret-mappings' ? 'alpha' : wanted;

/** Why an outcome failed: the message of the error itself, below the words that say which object it was. */
const causeOf = (error?: Error): string | undefined => {
  if (error === undefined) return undefined;
  const chain = chainOf(error).map((item) => (item as Error).message);
  return chain[0].startsWith('Error processing ') ? chain[1] : chain[0];
};

const messagesOf = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error }) => ({ id, message: causeOf(error) }));

/** A push of some files, with what was read and what the tenant saw. */
async function push(
  type: ConfigListType,
  files: Record<string, string>,
  select: unknown,
  env: Record<string, string> = {}
) {
  const tenant = type.tenant(NAMES);
  for (const [name, value] of Object.entries(env)) {
    tenant.state.setEnv(name, value);
  }
  const { reader, asked } = countingReader(files);
  const outcomes = await type.push({ reader, select, state: tenant.state });
  return {
    outcomes,
    asked,
    requests: tenant.requests(),
    written: type.written(tenant.requests()),
  };
}

/** A pull of the objects of a tenant. */
async function pull(
  type: ConfigListType,
  select?: unknown,
  names = NAMES,
  extra: unknown[] = []
) {
  const tenant = type.tenant(names, extra);
  const result = await type.pull({ select, state: tenant.state });
  return { result, requests: tenant.requests() };
}

/** A reader that lists every entry of every folder twice. */
const listingTwice = (files: Record<string, string>): FileSetReader => {
  const inner = readerOf(files);
  return {
    readFile: (path) => inner.readFile(path),
    async listDirectory(path) {
      const entries = await inner.listDirectory(path);
      // the realms of a tree are not what is under test
      return path === 'realms' || entries === undefined
        ? entries
        : [...entries, ...entries];
    },
  };
};

describe.each(CONFIG_LIST_KEYS)(
  '%s: a pull that is given a selection',
  (key) => {
    const type = CONFIG_LIST_TYPES[key];

    it.each(selections(type))(
      'by %s sends the requests of the full pull and keeps the files of the selected objects, byte for byte, and owns no folder',
      async (_member, select, names) => {
        const full = await pull(type);

        const { result, requests } = await pull(type, select);

        expect(requests).toEqual(full.requests);
        expect(result.fileSet.ownedFolders).toEqual([]);
        const wanted = new Set(
          names.map((name) =>
            type.jsonPath(
              type.key === 'org-privileges' ? type.idOf(name) : name
            )
          )
        );
        const expected = full.result.fileSet.files.filter((file) =>
          names.some((name) =>
            type.folders
              ? file.path.startsWith(`${type.folder}/${name}/`)
              : wanted.has(file.path)
          )
        );
        expect(expected.length).toBeGreaterThanOrEqual(names.length);
        expect(result.fileSet.files).toEqual(expected);
        // only the references that were made for the secrets of the selected objects
        expect(result.findings.filter(({ kind }) => kind !== 'notice')).toEqual(
          []
        );
      }
    );

    it.each([
      ['id', { id: type.idOf('oracle') }, type.idOf('oracle')],
      ['name', { name: type.nameOf('oracle') }, type.nameOf('oracle')],
    ] as const)(
      'by the %s of an object that the tenant does not have gives no file and one finding',
      async (member, select, wanted) => {
        const { result } = await pull(type, select);

        expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
        if (key === 'secret-mappings') {
          expect(result.findings).toEqual([
            member === 'id'
              ? {
                  kind: 'unreadable',
                  id: `alpha/${wanted}`,
                  message: 'the realm has no object with this id',
                }
              : {
                  kind: 'unreadable',
                  name: wanted,
                  message:
                    'the realm has no object with this name (in the realm alpha)',
                },
          ]);
        } else {
          expect(result.findings).toEqual([
            {
              kind: 'unreadable',
              [member]: wanted,
              message: `the list holds no ${NOUNS[key]} with this ${member}`,
            },
          ]);
        }
      }
    );

    it('by prefixes that no name starts with gives nothing and no finding', async () => {
      const { result } = await pull(type, { prefixes: ['oracle'] });

      expect(result).toEqual({
        fileSet: { files: [], ownedFolders: [] },
        findings: [],
      });
    });

    it.each(HOSTILE_SELECTIONS)(
      'refuses %s with one finding and sends nothing',
      async (_label, make) => {
        const { result, requests } = await pull(type, make());

        expect(requests).toEqual([]);
        expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
        expect(result.findings).toEqual([
          { kind: 'refused', message: expect.any(String) },
        ]);
        expect(JSON.stringify(result.findings)).not.toContain(CALLER_SECRET);
      }
    );

    it.each(ODD_BUT_FINE_SELECTIONS)('takes %s', async (_label, make) => {
      const { result, requests } = await pull(type, make());

      expect(requests).not.toEqual([]);
      expect(result.findings.map((finding) => finding.kind)).not.toContain(
        'refused'
      );
    });

    it('is not moved by what is put on `Object.prototype`', async () => {
      const full = await pull(type);
      const selected = await pull(type, { name: type.nameOf('zion') });
      const prototype = Object.prototype as unknown as Record<string, unknown>;
      const members = {
        select: { id: type.idOf('zion') },
        selection: { noun: 'x', nameOf: () => 'x' },
        idProperty: 'source',
        leavesUnreadable: true,
      };
      Object.assign(prototype, members);
      try {
        expect((await pull(type)).result).toEqual(full.result);
        expect(
          (await pull(type, { name: type.nameOf('zion') })).result
        ).toEqual(selected.result);
      } finally {
        for (const member of Object.keys(members)) delete prototype[member];
      }
    });
  }
);

describe.each(CONFIG_LIST_KEYS)(
  '%s: a push that is given a selection',
  (key) => {
    const type = CONFIG_LIST_TYPES[key];

    it.each(selections(type))(
      'by %s sends what the full push sends for the selected objects, and nothing else',
      async (_member, select, names) => {
        const full = await push(type, filesOf(type, names), undefined);

        const selected = await push(type, filesOf(type), select);

        expect(selected.requests).toEqual(full.requests);
        expect(outcomeData(selected.outcomes)).toEqual(
          outcomeData(full.outcomes)
        );
        expect([...selected.written].sort()).toEqual([...names].sort());
      }
    );

    it('reads no text of an object that was not selected, and checks no file of it for what is wrong', async () => {
      const noId = type.named ? { name: undefined } : { _id: undefined };
      const files = {
        ...type.files('zion'),
        ...type.files('matrix', { note: '&{esv.zz.not.there}' }),
        ...type.files('noid', noId),
        ...type.files('oracle', {}, 'twin'),
        ...type.files('oracle', {}, 'triplet'),
      };

      const { outcomes, asked, written, requests } = await push(type, files, {
        name: type.nameOf('zion'),
      });

      expect(outcomes).toEqual([{ id: outcomeIdOf(type, 'zion') }]);
      expect(written).toEqual(['zion']);
      expect(
        requests.filter(({ path }) => path.startsWith('/environment'))
      ).toEqual([]);
      // of the folder of another object the JSON is read, to know whose it is, and nothing else
      expect(
        asked.read.filter(
          (path) => !path.endsWith('.json') && !path.includes('/zion/')
        )
      ).toEqual([]);
    });

    it.each([
      ['id', { id: type.idOf('oracle') }, type.idOf('oracle')],
      ['name', { name: type.nameOf('oracle') }, type.nameOf('oracle')],
    ] as const)(
      'by the %s of an object that no file holds is one outcome with an error, and nothing is sent',
      async (_member, select, wanted) => {
        const { outcomes, requests } = await push(type, filesOf(type), select);

        expect(requests).toEqual([]);
        expect(messagesOf(outcomes)).toEqual([
          { id: missingId(type, wanted), message: missingWords(type) },
        ]);
      }
    );

    it('by prefixes that no name starts with gives no outcome', async () => {
      const { outcomes, requests } = await push(type, filesOf(type), {
        prefixes: ['oracle'],
      });

      expect(outcomes).toEqual([]);
      expect(requests).toEqual([]);
    });

    it.each([
      ['is not JSON', '{ not json'],
      ['is a number', '5\n'],
      ['is a list', '[]\n'],
      ['is null', 'null\n'],
      ['has a placeholder without a value', '{ "note": "${ZION_MISSING}" }'],
    ])(
      'leaves a file that %s alone next to the selected object, and every outcome is that of its file',
      async (_what, text) => {
        const files = {
          ...type.files('zion'),
          ...type.files('zion-two'),
          [type.jsonPath('broken')]: text,
          [type.jsonPath('zz-broken')]: text,
        };

        const { outcomes, written } = await push(type, files, {
          prefixes: ['zion'],
        });

        const leftAlone = (at: string) => ({
          id: type.jsonPath(at),
          skipped:
            type.key === 'secret-mappings'
              ? 'the file cannot be used, and the object that was selected is in another file of its realm, so this one is left alone'
              : `the ${holderOf(type)} cannot be used, and the ${NOUNS[key]} that was selected is in another ${holderOf(type)}, so this one is left alone`,
        });
        expect([...written].sort()).toEqual(['zion', 'zion-two']);
        expect(outcomes).toHaveLength(4);
        for (const outcome of [
          { id: outcomeIdOf(type, 'zion') },
          { id: outcomeIdOf(type, 'zion-two') },
          leftAlone('broken'),
          leftAlone('zz-broken'),
        ]) {
          expect(outcomes).toContainEqual(outcome);
        }
      }
    );

    it('keeps the failure of a file that cannot be read when nothing holds the selected object', async () => {
      const files = {
        ...type.files('matrix'),
        [type.jsonPath('broken')]: '{ not json',
      };

      const { outcomes, requests } = await push(type, files, {
        name: type.nameOf('zion'),
      });

      expect(requests).toEqual([]);
      expect(outcomes[0].id).toBe(type.jsonPath('broken'));
      expect(outcomes[0].error).toBeDefined();
      // a realm in which a file failed gives no outcome of its own: the file may have been the one
      expect(messagesOf(outcomes.slice(1))).toEqual(
        type.key === 'secret-mappings'
          ? []
          : [{ id: type.nameOf('zion'), message: missingWords(type) }]
      );
    });

    it('matches the object that a file holds once its placeholders are filled, and fails a file that has one without a value', async () => {
      const filled = await push(
        type,
        type.files('zion', { note: '${ZION_NOTE}' }),
        { name: type.nameOf('zion') },
        { ZION_NOTE: 'filled' }
      );
      expect(filled.outcomes).toEqual([{ id: outcomeIdOf(type, 'zion') }]);
      expect(filled.written).toEqual(['zion']);

      const unfilled = await push(
        type,
        type.files('zion', { note: '${ZION_MISSING}' }),
        { name: type.nameOf('zion') }
      );
      expect(unfilled.requests).toEqual([]);
      expect(everythingOf(unfilled.outcomes[0].error)).toContain(
        'ZION_MISSING'
      );
    });

    it('refuses every selected file that holds the id of another selected one, and writes none of them', async () => {
      const files = {
        ...type.files('zion'),
        ...type.files('zion', {}, 'zion-again'),
        ...type.files('zion', {}, 'zion-third'),
      };

      const { outcomes, requests } = await push(type, files, {
        id: type.idOf('zion'),
      });

      const member = type.named ? 'name' : '_id';
      expect(requests).toEqual([]);
      // the order in which the push reads them: by the names of the folders, or by the paths of the files
      const paths = (
        type.folders
          ? ['zion', 'zion-again', 'zion-third']
          : ['zion-again', 'zion-third', 'zion']
      ).map(type.jsonPath);
      expect(outcomes.map(({ error }) => causeOf(error)).sort()).toEqual(
        paths
          .map(
            (path) =>
              `The file ${path} holds the same ${member} as the files ${paths
                .filter((other) => other !== path)
                .join(', ')}.`
          )
          .sort()
      );
    });

    it('leaves a file that cannot be read alone also when the selected files were all refused, and says that they cannot be used', async () => {
      const files = {
        ...type.files('zion'),
        ...type.files('zion', {}, 'zion-again'),
        [type.jsonPath('broken')]: '{ not json',
      };

      const { outcomes, requests } = await push(type, files, {
        id: type.idOf('zion'),
      });

      expect(requests).toEqual([]);
      expect(outcomes).toHaveLength(3);
      expect(outcomes).toContainEqual({
        id: type.jsonPath('broken'),
        skipped:
          type.key === 'secret-mappings'
            ? 'the file cannot be used, and the object that was selected is in another file of its realm, so this one is left alone'
            : `the ${holderOf(type)} cannot be used, and the ${holderOf(type)} of the ${NOUNS[key]} that was selected cannot be used either, so this one is left alone`,
      });
    });

    it('writes an object once for a reader that lists a name twice', async () => {
      const tenant = type.tenant(NAMES);

      const outcomes = await type.push({
        reader: listingTwice(filesOf(type)),
        select: { name: type.nameOf('zion') },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: outcomeIdOf(type, 'zion') }]);
      expect(type.written(tenant.requests())).toEqual(['zion']);
    });

    it('gives the outcome of a selected object that is missing for a folder that is not there', async () => {
      const { outcomes, requests } = await push(type, {}, { name: 'zion' });

      expect(requests).toEqual([]);
      // a type by realm has no realm to say it for
      expect(messagesOf(outcomes)).toEqual(
        type.key === 'secret-mappings'
          ? []
          : [{ id: 'zion', message: missingWords(type) }]
      );
    });

    it.each(HOSTILE_SELECTIONS)(
      'throws for %s before it lists or reads anything',
      async (_label, make) => {
        const tenant = type.tenant(NAMES);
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

    it('is not moved by what is put on `Object.prototype`', async () => {
      const files = {
        ...filesOf(type),
        [type.jsonPath('broken')]: '{ not json',
      };
      const full = await push(type, files, undefined);
      const selected = await push(type, files, { name: type.nameOf('zion') });
      const prototype = Object.prototype as unknown as Record<string, unknown>;
      const members = {
        select: { id: type.idOf('zion') },
        skipped: 'x',
        selected: true,
        unreadable: true,
        leavesUnreadable: false,
        leavesMissing: false,
        refusesEveryDuplicate: false,
      };
      Object.assign(prototype, members);
      try {
        const polluted = await push(type, files, undefined);
        const narrowed = await push(type, files, { name: type.nameOf('zion') });

        expect(polluted.requests).toEqual(full.requests);
        expect(narrowed.requests).toEqual(selected.requests);
      } finally {
        for (const member of Object.keys(members)) delete prototype[member];
      }
    });
  }
);

describe.each(['remote-proxies', 'connector-definitions'])(
  '%s: the references of the secrets in a pull that is given a selection',
  (key) => {
    const type = CONFIG_LIST_TYPES[key];

    it('are those of the full pull, also for a name whose reference another object has first', async () => {
      // `zion-x` and `zion.x` give one reference, and the one whose id sorts first has it
      const names = ['zion-x', 'zion.x'];
      const full = await pull(type, undefined, names);
      const ofSecond = full.result.fileSet.files.find(
        (file) => file.path === type.jsonPath('zion.x')
      );

      const { result } = await pull(type, { name: 'zion.x' }, names);

      expect(result.fileSet.files).toEqual([ofSecond]);
      const ofFirst = full.result.fileSet.files.find(
        (file) => file.path === type.jsonPath('zion-x')
      );
      const referencesOf = (content?: string) =>
        content?.match(/&\{esv\.[^}]+\}/g) ?? [];
      expect(referencesOf(ofSecond?.content)).not.toEqual([]);
      expect(referencesOf(ofSecond?.content)).not.toEqual(
        referencesOf(ofFirst?.content)
      );
    });
  }
);

describe.each(['connector-mappings', 'managed-objects'])(
  '%s: a selection and the replacement of the whole configuration',
  (key) => {
    const type = CONFIG_LIST_TYPES[key];

    it('are refused together before anything is listed, read or sent', async () => {
      const tenant = type.tenant(NAMES);
      const { reader, asked } = countingReader(filesOf(type));

      await expect(
        type.push({
          reader,
          replaceAll: true,
          select: { name: 'zion' },
          state: tenant.state,
        } as never)
      ).rejects.toThrow(
        /^Nothing was sent: a selection cannot replace the (sync|managed) configuration, which would delete every /
      );

      expect(asked).toEqual({ read: [], listed: [] });
      expect(tenant.requests()).toEqual([]);
    });
  }
);

describe.each(['connector-mappings', 'managed-objects'])(
  '%s: a script that refers to a file outside its folder',
  (key) => {
    const type = CONFIG_LIST_TYPES[key];
    const outside = (file: unknown) => ({
      onDelete: { type: 'text/javascript', file },
    });

    it.each([
      ['goes up and out of the folder', '../../outside.js'],
      ['goes up with a backslash', '..\\outside.js'],
      ['is absolute', '/opt/openidm/script/x.js'],
      ['starts with a drive letter', 'C:x.js'],
      ['is no text', 7],
    ])(
      'refuses the object whose reference %s, with or without a selection, and sends nothing for it',
      async (_what, file) => {
        const files = {
          ...type.files('zion', outside(file)),
          ...type.files('matrix'),
          'outside.js': 'outside\n',
        };
        for (const select of [undefined, { name: 'zion' }]) {
          const { outcomes, asked, written } = await push(type, files, select);

          expect(written).toEqual(select === undefined ? ['matrix'] : []);
          const failed = outcomes.filter((outcome) => outcome.error);
          expect(failed).toHaveLength(1);
          expect(causeOf(failed[0].error)).toMatch(
            /refers to a file outside the folder of the (mapping|managed object)\.$/
          );
          expect(asked.read).not.toContain('outside.js');
          expect(everythingOf(failed[0].error)).not.toContain('outside.js');
        }
      }
    );

    it('refuses one that lies deeper in the object', async () => {
      const files = type.files('zion', {
        properties: [{ transform: outside('../x.js').onDelete }],
      });

      const { outcomes, requests } = await push(type, files, undefined);

      expect(requests).toEqual([]);
      expect(causeOf(outcomes[0].error)).toContain('outside the folder');
    });

    it('keeps a reference to a file of the server that stays in the folder', async () => {
      const files = type.files('zion', outside('script/x.js'));

      const { outcomes, written } = await push(type, files, undefined);

      expect(outcomes.filter((outcome) => outcome.error)).toEqual([]);
      expect(written).toEqual(['zion']);
    });

    it('sends nothing for a replacement of the whole configuration that holds one', async () => {
      const tenant = type.tenant(NAMES);

      const outcomes = await type.push({
        reader: readerOf({
          ...type.files('zion', outside('../x.js')),
          ...type.files('matrix'),
        }),
        replaceAll: true,
        state: tenant.state,
      } as never);

      expect(tenant.requests()).toEqual([]);
      expect(outcomes.every((outcome) => outcome.error)).toBe(true);
    });
  }
);

describe('managed objects', () => {
  const type = CONFIG_LIST_TYPES['managed-objects'];

  it('leaves a folder that holds no JSON alone in a push that is given a selection, also when nothing holds the selected type', async () => {
    const files = {
      ...type.files('zion'),
      'managed-objects/nojson/notes.txt': 'no json\n',
    };
    const leftAlone = {
      id: 'managed-objects/nojson/nojson.json',
      skipped: 'the folder holds no JSON of its name, so it is left alone',
    };

    const found = await push(type, files, { name: 'zion' });
    const missing = await push(type, files, { name: 'matrix' });

    expect(found.outcomes).toEqual([leftAlone, { id: 'zion' }]);
    expect(missing.outcomes).toEqual([
      leftAlone,
      { id: 'matrix', error: expect.anything() },
    ]);
  });

  it('writes and reads the schema files of the selected type only, and says that it is missing after them', async () => {
    const files = {
      ...type.files('zion'),
      ...type.files('matrix'),
      'managed-objects/zion/schema/zion.schema.owner.json': jsonText({
        type: 'relationship',
      }),
      'managed-objects/matrix/schema/matrix.schema.owner.json': jsonText({
        type: 'relationship',
      }),
    };
    const tenant = type.tenant(NAMES);
    const { reader, asked } = countingReader(files);

    const outcomes = await pushManagedObjectsConfig({
      reader,
      select: { prefixes: ['zion'] },
      state: tenant.state,
    });

    expect(outcomes).toEqual([
      { id: 'zion' },
      { id: 'zion/schema/zion.schema.owner.json' },
    ]);
    expect(asked.listed.filter((path) => path.includes('matrix'))).toEqual([]);
    expect(
      tenant.requests().filter(({ path }) => path.includes('matrix'))
    ).toEqual([]);
  });

  it('reads the schema of the custom relationships of every type as the full pull does, and keeps the findings of the selected one', async () => {
    const custom = (name: string) => ({
      name,
      schema: { properties: { owner: { type: 'relationship' } } },
    });
    const routes = () => ({
      'GET /openidm/config/repo.ds': {
        data: {
          resourceMapping: {
            genericMapping: Object.fromEntries(
              ['zion', 'matrix'].map((name) => [
                `managed/${name}`,
                {
                  properties: {
                    owner: {
                      type: 'reference',
                      ldapAttribute: 'fr-idm-reference-owner',
                    },
                  },
                },
              ])
            ),
          },
        },
      },
      'GET /openidm/config/managed': {
        data: { _id: 'managed', objects: [custom('zion'), custom('matrix')] },
      },
      'GET *': { status: 500, data: {} },
    });
    const full = routedTenant(routes());
    const all = await pullManagedObjectsConfig({
      customRelationships: true,
      state: full.state,
    });
    const tenant = routedTenant(routes());

    const result = await pullManagedObjectsConfig({
      customRelationships: true,
      select: { name: 'zion' },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual(full.seen());
    expect(all.findings).toHaveLength(2);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
    expect(result.findings).toEqual([
      {
        kind: 'refused',
        id: 'zion',
        name: 'zion',
        message:
          'the schema of a custom relationship could not be read (HTTP 500)',
      },
    ]);
  });
});

describe('a mapping of the sync configuration with the name of a mapping configuration', () => {
  const tenant = () =>
    routedTenant({
      'GET /openidm/config/sync': {
        data: { _id: 'sync', mappings: [{ name: 'zion' }, { name: 'matrix' }] },
      },
      "GET /openidm/config?_queryFilter=_id%20sw%20'mapping'": listAnswer({
        _id: 'mapping/zion',
        name: 'zion',
      }),
    });
  const collision = {
    kind: 'collision',
    id: 'zion',
    firstId: 'zion',
    name: 'zion',
    message:
      'a mapping of the sync configuration has the same name: it is written, and the mapping configuration is not',
  };

  it.each([
    ['its own name', 'zion', [collision]],
    ['another name', 'matrix', []],
  ])(
    'is a finding of a pull that is given %s only when that name is selected',
    async (_words, name, findings) => {
      const result = await pullConnectorMappingsConfig({
        select: { name },
        state: tenant().state,
      });

      expect(result.fileSet.files).toHaveLength(1);
      expect(result.findings).toEqual(findings);
    }
  );
});

describe('a remote proxy with a name that no remote proxy can have', () => {
  const type = CONFIG_LIST_TYPES['remote-proxies'];
  const refused = {
    kind: 'refused',
    id: 'external.idm/a b',
    name: 'a b',
    message: 'its name is not a name that a remote proxy can have',
  };

  it.each([
    ['its own name', 'a b', [refused]],
    ['another name', 'zion', []],
  ])(
    'is a finding of a pull that is given %s only when that name is selected',
    async (_words, name, findings) => {
      const { result } = await pull(type, { name }, ['zion', 'a b']);

      expect(result.findings.filter(({ kind }) => kind !== 'notice')).toEqual(
        findings
      );
    }
  );
});

describe('a selected managed object type that fails after its folder was matched', () => {
  const type = CONFIG_LIST_TYPES['managed-objects'];

  it.each([
    ['its name is not one that a request can carry', 'zion#1', undefined],
    [
      'its schema folder cannot be listed',
      'zion',
      'managed-objects/zion1/schema',
    ],
  ])(
    'is found when %s: no outcome says that it is missing, and a folder that cannot be read is left alone',
    async (_words, name, unlistable) => {
      const inner = readerOf({
        ...type.files(name, {}, 'zion1'),
        [type.jsonPath('broken')]: '{ not json',
      });
      const tenant = type.tenant(['zion']);

      const outcomes = await pushManagedObjectsConfig({
        reader: {
          readFile: (path) => inner.readFile(path),
          async listDirectory(path) {
            if (path === unlistable) throw new Error('cannot be listed');
            return inner.listDirectory(path);
          },
        },
        select: { name },
        state: tenant.state,
      });

      expect(tenant.requests()).toEqual([]);
      expect(outcomes).toEqual([
        {
          id: type.jsonPath('broken'),
          skipped:
            'the folder cannot be used, and the folder of the managed object type that was selected cannot be used either, so this one is left alone',
        },
        { id: type.jsonPath('zion1'), error: expect.anything() },
      ]);
    }
  );
});

describe('organization privileges', () => {
  const type = CONFIG_LIST_TYPES['org-privileges'];
  const failing = (status: number) =>
    type.tenant(
      ['zion', 'matrix'],
      [['GET /openidm/config/zionOrgPrivileges', { status, data: {} }]]
    );

  it('says of a selected entity that the tenant does not have both that it does not exist and that none has its id', async () => {
    const tenant = failing(404);

    const result = await pullOrgPrivilegesConfig({
      select: { name: 'zionOrgPrivileges' },
      state: tenant.state,
    });

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'zionOrgPrivileges',
        name: 'zionOrgPrivileges',
        message: 'it does not exist',
      },
      {
        kind: 'unreadable',
        name: 'zionOrgPrivileges',
        message:
          'the list holds no organization privileges configuration with this name',
      },
    ]);
  });

  it('does not say that a selected entity is missing when it could not be read', async () => {
    const tenant = failing(500);

    const result = await pullOrgPrivilegesConfig({
      select: { id: 'zionOrgPrivileges' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'zionOrgPrivileges',
        name: 'zionOrgPrivileges',
        message: 'it could not be read (HTTP 500)',
      },
    ]);
  });

  it('shows nothing of an entity that could not be read and was not selected', async () => {
    const tenant = failing(500);

    const result = await pullOrgPrivilegesConfig({
      select: { name: 'matrixOrgPrivileges' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toHaveLength(1);
  });

  it('keeps the finding of a list of realms that cannot be read, and adds none', async () => {
    const tenant = routedTenant({
      [REALMS_ROUTE]: { status: 403, data: {} },
    });

    const result = await pullOrgPrivilegesConfig({
      select: { id: 'zionOrgPrivileges' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 403)',
      },
    ]);
  });

  it('refuses a selected file of the root realm on Cloud, and does not say that none holds it', async () => {
    const tenant = type.tenant(['zion']);

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        'org-privileges/privileges.json': jsonText({ _id: 'privileges' }),
      }),
      select: { id: 'privileges' },
      state: tenant.state,
    });

    expect(tenant.requests()).toEqual([]);
    expect(messagesOf(outcomes)).toEqual([
      {
        id: 'org-privileges/privileges.json',
        message:
          'The file org-privileges/privileges.json holds the id of the organization privileges of the root realm, which a Cloud deployment does not have.',
      },
    ]);
  });
});

describe('secret mappings of two realms', () => {
  const list = (realm: string) =>
    `GET ${amRealm(realm)}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings?_queryFilter=true`;
  const tenant = () =>
    routedTenant({
      [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
      [list('alpha')]: listAnswer({ _id: 'zion', secretId: 'zion' }),
      [list('bravo')]: listAnswer({ _id: 'matrix', secretId: 'matrix' }),
      'PUT *': { data: {} },
    });

  it('gives the file of the realm that has the mapping, and says it of the realm that does not', async () => {
    const result = await pullSecretMappingsConfig({
      select: { id: 'zion' },
      state: tenant().state,
    });

    expect(result.fileSet.files.map((file) => file.path)).toEqual([
      'realms/alpha/secret-mappings/zion.json',
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'bravo/zion',
        message: 'the realm has no object with this id',
      },
    ]);
  });

  it('writes the mapping of the realm that has it, with one outcome for each realm that does not', async () => {
    const seen = tenant();

    const outcomes = await pushSecretMappingsConfig({
      reader: readerOf({
        'realms/alpha/secret-mappings/zion.json': jsonText({
          _id: 'zion',
          secretId: 'zion',
        }),
        'realms/bravo/secret-mappings/matrix.json': jsonText({
          _id: 'matrix',
          secretId: 'matrix',
        }),
      }),
      select: { name: 'zion' },
      state: seen.state,
    });

    expect(messagesOf(outcomes)).toEqual([
      { id: 'alpha/zion', message: undefined },
      {
        id: 'bravo',
        message: 'No file of the realm holds the object that was selected.',
      },
    ]);
    expect(seen.requests().map(({ method }) => method)).toEqual(['PUT']);
  });
});

describe('the facade', () => {
  it('passes the selection of a pull and of a push to each type', async () => {
    const source = CONFIG_LIST_TYPES['remote-proxies'].tenant(['zion']);
    const library = FrodoLib({ host: source.state.getHost() });
    const { state } = library;
    state.setDeploymentType('cloud');
    state.setUseBearerTokenForAmApis(true);
    state.setBearerTokenMeta(source.state.getBearerTokenMeta());
    const empty = readerOf({});
    for (const [key, run] of [
      [
        'remote-proxies',
        () => library.idm.remoteProxy.pullRemoteProxiesConfig({ id: 'x' }),
      ],
      [
        'connector-definitions',
        () => library.idm.connector.pullConnectorDefinitionsConfig({ id: 'x' }),
      ],
      [
        'connector-mappings',
        () =>
          library.idm.mapping.pullConnectorMappingsConfig(true, { id: 'x' }),
      ],
      [
        'managed-objects',
        () =>
          library.idm.managed.schema.pullManagedObjectsConfig(false, {
            id: 'x',
          }),
      ],
      [
        'org-privileges',
        () => library.idm.config.pullOrgPrivilegesConfig('alpha', { id: 'x' }),
      ],
      [
        'secret-mappings',
        () =>
          library.secretStore.pullSecretMappingsConfig('alpha', { id: 'x' }),
      ],
    ] as const) {
      // the adapter of the tenant of the type that is asked
      CONFIG_LIST_TYPES[key].tenant([]);
      const result = await run();
      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toContainEqual(
        expect.objectContaining({
          kind: 'unreadable',
          id: key === 'secret-mappings' ? 'alpha/x' : 'x',
        })
      );
    }
    for (const run of [
      () => library.idm.remoteProxy.pushRemoteProxiesConfig(empty, { id: 'x' }),
      () =>
        library.idm.connector.pushConnectorDefinitionsConfig(empty, {
          id: 'x',
        }),
      () =>
        library.idm.mapping.pushConnectorMappingsConfig(empty, false, {
          id: 'x',
        }),
      () =>
        library.idm.managed.schema.pushManagedObjectsConfig(empty, false, {
          id: 'x',
        }),
      () => library.idm.config.pushOrgPrivilegesConfig(empty, { id: 'x' }),
    ]) {
      await expect(run()).resolves.toEqual([
        { id: 'x', error: expect.anything() },
      ]);
    }
    // a type by realm says it for each realm that the file set has a folder for
    await expect(
      library.secretStore.pushSecretMappingsConfig(empty, 'alpha', { id: 'x' })
    ).resolves.toEqual([{ id: 'alpha', error: expect.anything() }]);
  });

  it('refuses a selection with the replacement of a configuration', async () => {
    const tenant = CONFIG_LIST_TYPES['connector-mappings'].tenant([]);

    await expect(
      pushConnectorMappingsConfig({
        reader: readerOf({}),
        replaceAll: true,
        select: { id: 'x' },
        state: tenant.state,
      })
    ).rejects.toThrow('Nothing was sent');
  });
});
