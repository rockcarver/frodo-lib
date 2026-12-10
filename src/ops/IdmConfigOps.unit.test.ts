import { jest } from '@jest/globals';
import { CAPABILITY_META } from '../mcp/CapabilityMetadata';
import { State } from '../shared/State';

// The API layer is replaced as a whole (every function is listed), so that the reads below run against fake config
// entities: there are no recordings and no network.
const idmConfigApi = {
  getConfigStubs: jest.fn<(...args: any[]) => Promise<any>>(),
  getConfigEntities: jest.fn<(...args: any[]) => Promise<any>>(),
  getConfigEntitiesByType: jest.fn<(...args: any[]) => Promise<any>>(),
  getConfigEntity: jest.fn<(...args: any[]) => Promise<any>>(),
  putConfigEntity: jest.fn<(...args: any[]) => Promise<any>>(),
  patchConfigEntity: jest.fn<(...args: any[]) => Promise<any>>(),
  deleteConfigEntity: jest.fn<(...args: any[]) => Promise<any>>(),
};
jest.unstable_mockModule('../api/IdmConfigApi', () => idmConfigApi);

const {
  extractManagedObjectTypes,
  importSubConfigEntity,
  readSubConfigEntity,
  removeSubConfigEntity,
} = await import('./IdmConfigOps');

const state = {
  getDebugHandler: () => undefined,
  getDeploymentType: () => undefined,
  getEnvs: () => ({}),
} as unknown as State;

describe('managed-object type extraction', () => {
  test('validates, trims, deduplicates, and sorts names', () => {
    expect(
      extractManagedObjectTypes({
        objects: [
          { name: 'user' },
          { name: ' alpha_user ' },
          { name: 'user' },
          { name: '' },
          { name: 42 },
          null,
        ],
      })
    ).toEqual(['alpha_user', 'user']);
  });

  test.each([undefined, null, {}, { objects: null }, { objects: {} }])(
    'returns an empty list for malformed config: %p',
    (entity) => {
      expect(extractManagedObjectTypes(entity)).toEqual([]);
    }
  );
});

const refusesAsManagedSystemObjectType = {
  originalErrors: [
    expect.objectContaining({
      message: expect.stringMatching(/is a managed system object type/),
    }),
  ],
};

describe('managed system object type guard on the generic managed config path', () => {
  test.each(['svcacct', 'teammember'])(
    'readSubConfigEntity refuses managed system object type "%s"',
    async (name) => {
      await expect(
        readSubConfigEntity({ entityId: 'managed', name, state })
      ).rejects.toMatchObject(refusesAsManagedSystemObjectType);
    }
  );

  test.each(['svcacct', 'teammember'])(
    'importSubConfigEntity refuses managed system object type "%s"',
    async (name) => {
      await expect(
        importSubConfigEntity({
          entityId: 'managed',
          updatedSubConfigEntity: { name },
          options: { entitiesToImport: undefined, validate: false },
          state,
        })
      ).rejects.toMatchObject(refusesAsManagedSystemObjectType);
    }
  );

  test.each(['svcacct', 'teammember'])(
    'removeSubConfigEntity refuses managed system object type "%s"',
    async (name) => {
      await expect(
        removeSubConfigEntity({ entityId: 'managed', name, state })
      ).rejects.toMatchObject(refusesAsManagedSystemObjectType);
    }
  );
});

/** A fake tenant: the config entities that can be read, by id. Any other id is not found. */
function tenantWith(entities: Record<string, unknown>) {
  idmConfigApi.getConfigEntity.mockReset();
  idmConfigApi.getConfigEntity.mockImplementation(
    async ({ entityId }: { entityId: string }) => {
      if (!(entityId in entities)) {
        throw new Error(`Request failed with status code 404 (${entityId})`);
      }
      return entities[entityId];
    }
  );
}

describe('readSubConfigEntity: three failures, three messages', () => {
  test('the entity holds no list under its first key: the message names the entity and the key', async () => {
    tenantWith({ sync: { _id: 'sync', settings: { enabled: true } } });
    await expect(
      readSubConfigEntity({ entityId: 'sync', name: 'mapping1', state })
    ).rejects.toMatchObject({
      message:
        "config entity 'sync' has no list of named parts (its first key is 'settings')",
      originalErrors: [],
    });
  });

  test('the entity holds nothing but its _id: the message says so', async () => {
    tenantWith({ sync: { _id: 'sync' } });
    await expect(
      readSubConfigEntity({ entityId: 'sync', name: 'mapping1', state })
    ).rejects.toMatchObject({
      message:
        "config entity 'sync' has no list of named parts (it holds no key besides _id)",
    });
  });

  test('no element has the name (the name of the list was passed): the message lists the valid names', async () => {
    tenantWith({
      managed: {
        _id: 'managed',
        objects: [{ name: 'alpha_user' }, { name: 'bravo_user' }],
      },
    });
    await expect(
      readSubConfigEntity({ entityId: 'managed', name: 'objects', state })
    ).rejects.toMatchObject({
      message:
        "no part named 'objects' in 'managed'; valid names: alpha_user, bravo_user",
      originalErrors: [],
    });
  });

  test('a long list is cut after 20 names, and the message says how many more there are', async () => {
    const objects = Array.from({ length: 25 }, (_, index) => ({
      name: `type${String(index + 1).padStart(2, '0')}`,
    }));
    tenantWith({ managed: { _id: 'managed', objects } });
    const error = await readSubConfigEntity({
      entityId: 'managed',
      name: 'nothing',
      state,
    }).catch((caught) => caught);
    expect(error.message).toBe(
      `no part named 'nothing' in 'managed'; valid names: ${objects
        .slice(0, 20)
        .map((item) => item.name)
        .join(', ')} (and 5 more)`
    );
  });

  test.each([
    [20, 'adds nothing', ''],
    [21, 'says that 1 more exists', ' (and 1 more)'],
  ])(
    'at the limit: a list of %i names lists the first 20 and %s',
    async (count, _what, ending) => {
      const objects = Array.from({ length: count }, (_, index) => ({
        name: `type${String(index + 1).padStart(2, '0')}`,
      }));
      tenantWith({ managed: { _id: 'managed', objects } });
      const error = await readSubConfigEntity({
        entityId: 'managed',
        name: 'nothing',
        state,
      }).catch((caught) => caught);
      expect(error.message).toBe(
        `no part named 'nothing' in 'managed'; valid names: ${objects
          .slice(0, 20)
          .map((item) => item.name)
          .join(', ')}${ending}`
      );
    }
  );

  test('an empty list says that there are no valid names', async () => {
    tenantWith({ managed: { _id: 'managed', objects: [] } });
    await expect(
      readSubConfigEntity({ entityId: 'managed', name: 'alpha_user', state })
    ).rejects.toMatchObject({
      message: "no part named 'alpha_user' in 'managed'; valid names: none",
    });
  });

  test('the read itself failed: the generic message, with the cause', async () => {
    tenantWith({});
    const error = await readSubConfigEntity({
      entityId: 'managed',
      name: 'alpha_user',
      state,
    }).catch((caught) => caught);
    expect(error.message).toBe('Error reading sub config managed alpha_user');
    expect(error.originalErrors).toHaveLength(1);
    expect(error.originalErrors[0].message).toBe(
      'Error reading config entity managed'
    );
  });

  test('the same call fails with three different messages, one for each failure', async () => {
    const tenants = [
      { managed: { _id: 'managed', settings: {} } },
      { managed: { _id: 'managed', objects: [{ name: 'bravo_user' }] } },
      {},
    ];
    const messages: string[] = [];
    for (const tenant of tenants) {
      tenantWith(tenant);
      const error = await readSubConfigEntity({
        entityId: 'managed',
        name: 'alpha_user',
        state,
      }).catch((caught) => caught);
      messages.push(error.message);
    }
    expect(messages).toEqual([
      "config entity 'managed' has no list of named parts (its first key is 'settings')",
      "no part named 'alpha_user' in 'managed'; valid names: bravo_user",
      'Error reading sub config managed alpha_user',
    ]);
  });

  test('the element is returned when its name is in the list', async () => {
    tenantWith({
      managed: {
        _id: 'managed',
        objects: [
          { name: 'alpha_user', onCreate: { type: 'text/javascript' } },
        ],
      },
    });
    await expect(
      readSubConfigEntity({ entityId: 'managed', name: 'alpha_user', state })
    ).resolves.toEqual({
      name: 'alpha_user',
      onCreate: { type: 'text/javascript' },
    });
  });
});

describe('the example that the descriptor of readSubConfigEntity shows', () => {
  const meta = CAPABILITY_META['idm.config.readSubConfigEntity'];
  const example = {
    entityId: meta.parameterOverrides.entityId.examples[0] as string,
    name: meta.parameterOverrides.name.examples[0] as string,
  };

  test('is a managed object type of the entity managed', () => {
    expect(example).toEqual({ entityId: 'managed', name: 'alpha_user' });
  });

  test('runs as written against a fake tenant that holds the entities managed and sync', async () => {
    tenantWith({
      managed: {
        _id: 'managed',
        objects: [
          { name: 'alpha_role', schema: { properties: {} } },
          { name: 'alpha_user', schema: { properties: { userName: {} } } },
        ],
      },
      sync: { _id: 'sync', mappings: [{ name: 'sampleMapping' }] },
    });
    await expect(readSubConfigEntity({ ...example, state })).resolves.toEqual({
      name: 'alpha_user',
      schema: { properties: { userName: {} } },
    });
  });

  test('says in the text of the parameters that sync takes a mapping name, and that the list key is not a name', () => {
    expect(meta.parameterOverrides.entityId.description).toMatch(/sync/);
    expect(meta.parameterOverrides.name.description).toMatch(
      /sync a mapping name/
    );
    expect(meta.parameterOverrides.name.description).toMatch(
      /not the key of the list/
    );
  });
});
