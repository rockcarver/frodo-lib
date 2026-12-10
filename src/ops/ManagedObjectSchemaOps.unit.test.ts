import { jest } from '@jest/globals';
import type {
  ManagedObjectSchemaPropertyFields,
  ManagedObjectSchemaRelationshipPropertyFields,
} from './ManagedObjectSchemaOps';
import managedTemplate from './templates/cloud/managed.json' with { type: 'json' };

const getManagedObjectSchemaApi = jest.fn(
  async (_args?: any): Promise<any> => ({ properties: {} })
);
const getManagedObjectSchemaPropertyApi = jest.fn(
  async (_args?: any): Promise<any> => ({})
);
const putManagedObjectSchemaPropertyApi = jest.fn(
  async (_args?: any): Promise<any> => ({})
);
const deleteManagedObjectSchemaPropertyApi = jest.fn(
  async (_args?: any): Promise<any> => ({})
);

jest.unstable_mockModule('../api/ManagedObjectApi', () => ({
  deleteManagedObjectSchemaProperty: deleteManagedObjectSchemaPropertyApi,
  getManagedObjectSchema: getManagedObjectSchemaApi,
  getManagedObjectSchemaProperty: getManagedObjectSchemaPropertyApi,
  putManagedObjectSchemaProperty: putManagedObjectSchemaPropertyApi,
}));

const getConfigEntityApi = jest.fn(async (_args?: any): Promise<any> => ({}));
const putConfigEntityApi = jest.fn(async (_args?: any): Promise<any> => ({}));

jest.unstable_mockModule('../api/IdmConfigApi', () => ({
  getConfigEntity: getConfigEntityApi,
  putConfigEntity: putConfigEntityApi,
  getConfigEntities: jest.fn(async (): Promise<any> => []),
  getConfigEntitiesByType: jest.fn(async (): Promise<any> => []),
  getConfigStubs: jest.fn(async (): Promise<any> => ({ configurations: [] })),
  deleteConfigEntity: jest.fn(async (): Promise<any> => ({})),
}));

const {
  readManagedObjectSchema,
  setSchemaProperty,
  readManagedObjectSchemaProperty,
  updateManagedObjectSchemaProperty,
  removeManagedObjectSchemaProperty,
  buildManagedObjectSchemaPropertyPayload,
  extractManagedObjectSchemaPropertyFields,
  mergeManagedObjectSchemaPropertyFields,
  createManagedObjectSchemaFlatProperty,
  updateManagedObjectSchemaFlatProperty,
  removeManagedObjectSchemaFlatProperty,
  buildManagedObjectTypeSchema,
  createManagedObjectType,
  updateManagedObjectType,
  removeManagedObjectType,
  buildManagedObjectSchemaRelationshipPropertyPayload,
  extractManagedObjectSchemaRelationshipPropertyFields,
  toManagedObjectSchemaRelationshipReverseFields,
  inferManagedObjectSchemaRelationshipReverseIdentity,
  mergeManagedObjectSchemaRelationshipPropertyFields,
  readManagedObjectSchemaRelationshipPropertyOrNull,
  createManagedObjectSchemaRelationshipProperty,
  updateManagedObjectSchemaRelationshipProperty,
  removeManagedObjectSchemaRelationshipProperty,
} = await import('./ManagedObjectSchemaOps');

function mockStateWithDebug(deploymentType: string) {
  return {
    getDeploymentType: () => deploymentType,
    // the schema cache is kept for the tenant a state is pointed at (lib#1046), as every state has a host
    getHost: () => 'https://openam-frodo-dev.forgeblocks.com/am',
    getIdmHost: () => undefined,
    getDebugHandler: () => undefined,
    getBearerTokenMeta: () => undefined,
  } as any;
}

function mockConfigState() {
  return {
    getDeploymentType: () => 'cloud',
    getDebugHandler: () => undefined,
    getEnvs: () => ({}),
    getHost: () => 'https://openam-frodo-dev.forgeblocks.com/am',
    getIdmHost: () => undefined,
    getAmVersion: () => '7.3.0',
    getUsername: () => 'frodo-test',
    getFrodoVersion: () => '1.0.0',
    getBearerTokenMeta: () => undefined,
  } as any;
}

/** Sets up getConfigEntityApi to return a `managed` config entity with a single object type carrying the given schema. */
function mockManagedConfig(type: string, schema: Record<string, unknown>) {
  getConfigEntityApi.mockResolvedValue({
    _id: 'managed',
    objects: [{ name: type, schema }],
  });
}

describe('managed object schema property CRUD (v2 schema API, any IDM deployment)', () => {
  beforeEach(() => {
    getManagedObjectSchemaPropertyApi.mockReset();
    getManagedObjectSchemaPropertyApi.mockResolvedValue({
      type: 'string',
    });
    putManagedObjectSchemaPropertyApi.mockReset();
    putManagedObjectSchemaPropertyApi.mockResolvedValue({ type: 'string' });
    deleteManagedObjectSchemaPropertyApi.mockReset();
    deleteManagedObjectSchemaPropertyApi.mockResolvedValue({
      type: 'string',
    });
    getManagedObjectSchemaApi.mockReset();
  });

  test.each(['cloud', 'forgeops'])(
    'readManagedObjectSchemaProperty calls the v2 API on %s',
    async (deploymentType) => {
      const state = mockStateWithDebug(deploymentType);
      const result = await readManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: 'custom_merchantId',
        state,
      });
      expect(result).toEqual({ type: 'string' });
      expect(getManagedObjectSchemaPropertyApi).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'alpha_user',
          propertyName: 'custom_merchantId',
        })
      );
    }
  );

  test('readManagedObjectSchemaProperty refuses on classic without calling the API', async () => {
    const state = mockStateWithDebug('classic');
    await expect(
      readManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: 'custom_merchantId',
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({ message: expect.stringMatching(/IDM/) }),
      ],
    });
    expect(getManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test.each(['cloud', 'forgeops'])(
    'updateManagedObjectSchemaProperty writes on %s and invalidates the schema cache',
    async (deploymentType) => {
      const state = mockStateWithDebug(deploymentType);
      const type = `alpha_user_update_cache_test_${deploymentType}`;
      getManagedObjectSchemaApi.mockResolvedValueOnce({
        properties: { custom_merchantId: { type: 'string', version: 1 } },
      });
      const before = await readManagedObjectSchema({ type, state });
      expect(before.properties['custom_merchantId']).toEqual({
        type: 'string',
        version: 1,
      });

      await updateManagedObjectSchemaProperty({
        type,
        propertyName: 'custom_merchantId',
        propertyData: { type: 'string' },
        state,
      });
      expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledWith(
        expect.objectContaining({
          type,
          propertyName: 'custom_merchantId',
          propertyData: { type: 'string' },
        })
      );

      // Cache must be invalidated: a subsequent readManagedObjectSchema call
      // re-fetches instead of returning the pre-update cached value.
      getManagedObjectSchemaApi.mockResolvedValueOnce({
        properties: { custom_merchantId: { type: 'string', version: 2 } },
      });
      const after = await readManagedObjectSchema({
        type,
        refreshCache: false,
        state,
      });
      expect(after.properties['custom_merchantId']).toEqual({
        type: 'string',
        version: 2,
      });
      expect(getManagedObjectSchemaApi).toHaveBeenCalledTimes(2);
    }
  );

  test('updateManagedObjectSchemaProperty refuses on classic without calling the API', async () => {
    const state = mockStateWithDebug('classic');
    await expect(
      updateManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: 'custom_merchantId',
        propertyData: { type: 'string' },
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({ message: expect.stringMatching(/IDM/) }),
      ],
    });
    expect(putManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test.each(['cloud', 'forgeops'])(
    'removeManagedObjectSchemaProperty writes on %s and invalidates the schema cache',
    async (deploymentType) => {
      const state = mockStateWithDebug(deploymentType);
      const type = `alpha_user_remove_cache_test_${deploymentType}`;
      getManagedObjectSchemaApi.mockResolvedValueOnce({
        properties: { custom_merchantId: { type: 'string', version: 1 } },
      });
      await readManagedObjectSchema({ type, state });

      await removeManagedObjectSchemaProperty({
        type,
        propertyName: 'custom_merchantId',
        state,
      });
      expect(deleteManagedObjectSchemaPropertyApi).toHaveBeenCalledWith(
        expect.objectContaining({
          type,
          propertyName: 'custom_merchantId',
        })
      );

      getManagedObjectSchemaApi.mockResolvedValueOnce({ properties: {} });
      await readManagedObjectSchema({ type, state });
      expect(getManagedObjectSchemaApi).toHaveBeenCalledTimes(2);
    }
  );

  test('removeManagedObjectSchemaProperty refuses on classic without calling the API', async () => {
    const state = mockStateWithDebug('classic');
    await expect(
      removeManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: 'custom_merchantId',
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({ message: expect.stringMatching(/IDM/) }),
      ],
    });
    expect(deleteManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });
});

describe('buildManagedObjectSchemaPropertyPayload', () => {
  test('rejects an invalid property type', () => {
    expect(() =>
      buildManagedObjectSchemaPropertyPayload('custom_count', {
        type: 'integer' as any,
      })
    ).toThrow(/Invalid property type "integer"/);
  });

  test('rejects mismatched enumValues/enumTitles lengths', () => {
    expect(() =>
      buildManagedObjectSchemaPropertyPayload('custom_status', {
        type: 'string',
        enumValues: ['active', 'retired'],
        enumTitles: ['Active'],
      })
    ).toThrow(/enumTitles must have the same number of entries/);
  });

  test('collapses date/time/datetime/duration into type:string plus format', () => {
    for (const type of ['date', 'time', 'datetime', 'duration'] as const) {
      const payload = buildManagedObjectSchemaPropertyPayload('custom_field', {
        type,
      });
      expect(payload.type).toBe('string');
      expect(payload.format).toBe(type);
    }
  });

  test('wraps the leaf type under items when array is set', () => {
    const payload = buildManagedObjectSchemaPropertyPayload(
      'custom_callSigns',
      { type: 'string', array: true, title: 'Call Signs' }
    );
    expect(payload.type).toBe('array');
    expect(payload.items).toEqual({ type: 'string' });
    expect(payload.title).toBe('Call Signs');
  });

  test('defaults the title from the property name when not given', () => {
    const payload = buildManagedObjectSchemaPropertyPayload(
      'custom_availableFactors',
      { type: 'string' }
    );
    expect(payload.title).toBe('Custom Available Factors');
  });

  test('builds a script-derived virtual property from onRetrieveScript', () => {
    const payload = buildManagedObjectSchemaPropertyPayload(
      'custom_isFlightworthy',
      { type: 'boolean', onRetrieveScript: 'return true;' }
    );
    expect(payload.isVirtual).toBe(true);
    expect(payload.onRetrieve).toEqual({
      type: 'text/javascript',
      globals: {},
      source: 'return true;',
    });
    expect(payload.queryConfig).toBeUndefined();
  });

  test('builds an RDVP from deriveFromRelationship', () => {
    const payload = buildManagedObjectSchemaPropertyPayload(
      'custom_crewNames',
      {
        type: 'string',
        array: true,
        deriveFromRelationship: ['memberOfOrg'],
        deriveFields: ['sn'],
        flatten: true,
      }
    );
    expect(payload.isVirtual).toBe(true);
    expect(payload.queryConfig).toEqual({
      flattenProperties: true,
      referencedObjectFields: ['sn'],
      referencedRelationshipFields: ['memberOfOrg'],
    });
    expect(payload.onRetrieve).toBeUndefined();
  });
});

describe('extractManagedObjectSchemaPropertyFields', () => {
  test('round-trips a leaf property built by buildManagedObjectSchemaPropertyPayload', () => {
    const built = buildManagedObjectSchemaPropertyPayload('custom_status', {
      type: 'string',
      title: 'Status',
      enumValues: ['active', 'retired'],
      enumTitles: ['Active', 'Retired'],
      defaultValue: 'active',
      required: true,
      searchable: true,
    });
    const extracted = extractManagedObjectSchemaPropertyFields(built);
    expect(extracted.type).toBe('string');
    expect(extracted.array).toBe(false);
    expect(extracted.title).toBe('Status');
    expect(extracted.enumValues).toEqual(['active', 'retired']);
    expect(extracted.enumTitles).toEqual(['Active', 'Retired']);
    expect(extracted.defaultValue).toBe('active');
    expect(extracted.required).toBe(true);
    expect(extracted.searchable).toBe(true);
  });

  test('unwraps a date-format property back to type "date"', () => {
    const built = buildManagedObjectSchemaPropertyPayload('custom_hireDate', {
      type: 'date',
    });
    expect(extractManagedObjectSchemaPropertyFields(built).type).toBe('date');
  });

  test('unwraps an array property from items', () => {
    const built = buildManagedObjectSchemaPropertyPayload('custom_callSigns', {
      type: 'string',
      array: true,
    });
    const extracted = extractManagedObjectSchemaPropertyFields(built);
    expect(extracted.array).toBe(true);
    expect(extracted.type).toBe('string');
  });
});

type TemplateObjectType = { name: string; schema: Record<string, any> };
const templateTypes = (managedTemplate as { objects: TemplateObjectType[] })
  .objects;

/** A deep copy of the schema of one type of the Cloud managed.json template: real shapes, no hand-made fixtures. */
function templateSchema(typeName: string): Record<string, any> {
  const found = templateTypes.find((t) => t.name === typeName);
  if (!found) throw new Error(`template type ${typeName} not found`);
  return structuredClone(found.schema);
}

describe("setSchemaProperty and the type's required list", () => {
  describe('the list is driven only by a boolean required on the property data', () => {
    // [description, list before, property data, list after]
    test.each<[string, string[] | undefined, Record<string, unknown>, any]>([
      [
        'absent: the name stays in the list',
        ['userName', 'mail'],
        { type: 'string' },
        ['userName', 'mail'],
      ],
      [
        'absent: a name that is not in the list is not added',
        ['mail'],
        { type: 'string' },
        ['mail'],
      ],
      ['absent: no list is created', undefined, { type: 'string' }, undefined],
      [
        'an empty array (an object property keeps its own list there): the name stays in the list',
        ['userName', 'mail'],
        { type: 'object', required: [] },
        ['userName', 'mail'],
      ],
      [
        'an empty array: a name that is not in the list is not added',
        ['mail'],
        { type: 'object', required: [] },
        ['mail'],
      ],
      [
        'a non-empty array: a name that is not in the list is not added',
        ['mail'],
        { type: 'object', required: ['a'] },
        ['mail'],
      ],
      [
        'a non-empty array: no list is created',
        undefined,
        { type: 'object', required: ['a'] },
        undefined,
      ],
      [
        'a string: the list is left alone',
        ['mail'],
        { type: 'string', required: 'yes' },
        ['mail'],
      ],
      [
        'null: the name stays in the list',
        ['userName', 'mail'],
        { type: 'string', required: null },
        ['userName', 'mail'],
      ],
      [
        'true: the name is added at the end',
        ['mail'],
        { type: 'string', required: true },
        ['mail', 'userName'],
      ],
      [
        'true: the name is not added twice',
        ['userName', 'mail'],
        { type: 'string', required: true },
        ['userName', 'mail'],
      ],
      [
        'true: a missing list is created with the name',
        undefined,
        { type: 'string', required: true },
        ['userName'],
      ],
      [
        'false: the name is removed and the others keep their order',
        ['mail', 'userName', 'sn'],
        { type: 'string', required: false },
        ['mail', 'sn'],
      ],
      [
        'false: a name that is not in the list leaves the list as it was',
        ['mail'],
        { type: 'string', required: false },
        ['mail'],
      ],
      [
        'false: no list is created',
        undefined,
        { type: 'string', required: false },
        undefined,
      ],
      [
        'false: removing the only name leaves an empty list, not a missing one',
        ['userName'],
        { type: 'string', required: false },
        [],
      ],
    ])('%s', (_description, before, propertyData, after) => {
      const given = before ? [...before] : undefined;
      const container: Record<string, any> = { properties: {} };
      if (given) container.required = given;
      setSchemaProperty(container, 'userName', propertyData);
      if (after === undefined) {
        expect('required' in container).toBe(false);
      } else {
        expect(container.required).toEqual(after);
      }
      // the array that the caller passed is not changed in place
      expect(given).toEqual(before);
    });
  });

  test('a false required leaves the place of the name in order as it was', () => {
    const container: Record<string, any> = {
      properties: { mail: { type: 'string' }, userName: { type: 'string' } },
      order: ['userName', 'mail'],
      required: ['userName'],
    };
    setSchemaProperty(container, 'userName', {
      type: 'string',
      required: false,
    });
    expect(container.order).toEqual(['userName', 'mail']);
    expect(container.required).toEqual([]);
  });

  test('still writes the property and appends its name to order once', () => {
    const container: Record<string, any> = {
      properties: { mail: { type: 'string' } },
      order: ['mail'],
    };
    setSchemaProperty(container, 'userName', { type: 'string', title: 'U' });
    setSchemaProperty(container, 'userName', { type: 'string', title: 'V' });
    expect(container.properties.userName).toEqual({
      type: 'string',
      title: 'V',
    });
    expect(container.properties.mail).toEqual({ type: 'string' });
    expect(container.order).toEqual(['mail', 'userName']);
    expect('required' in container).toBe(false);
  });

  describe('import of an unchanged export (the template schemas)', () => {
    test.each(
      templateTypes
        .filter((t) => Object.keys(t.schema.properties ?? {}).length > 0)
        .map((t) => t.name)
    )(
      '%s: importing each property as exported leaves the required list as it was',
      (typeName) => {
        const original = templateSchema(typeName);
        const changed: string[] = [];
        for (const name of Object.keys(original.properties ?? {})) {
          const schema = templateSchema(typeName);
          setSchemaProperty(
            schema,
            name,
            structuredClone(schema.properties[name])
          );
          if (
            'required' in schema !== 'required' in original ||
            JSON.stringify(schema.required) !==
              JSON.stringify(original.required)
          ) {
            changed.push(name);
          }
        }
        expect(changed).toEqual([]);
      }
    );

    test('userName (a required property of the type, no required key on the property) keeps its place in the list', () => {
      const schema = templateSchema('alpha_user');
      expect(schema.properties.userName).not.toHaveProperty('required');
      setSchemaProperty(
        schema,
        'userName',
        structuredClone(schema.properties.userName)
      );
      expect(schema.required).toEqual(['userName', 'givenName', 'sn', 'mail']);
    });

    test.each(['preferences', 'lastSync'])(
      '%s (an object property that carries its own required array) is not added to the list',
      (name) => {
        const schema = templateSchema('alpha_user');
        expect(schema.properties[name].required).toEqual([]);
        setSchemaProperty(
          schema,
          name,
          structuredClone(schema.properties[name])
        );
        expect(schema.required).toEqual([
          'userName',
          'givenName',
          'sn',
          'mail',
        ]);
      }
    );

    test('a type without a required list does not get one', () => {
      const schema = templateSchema('teammembergroup');
      expect('required' in schema).toBe(false);
      const [name] = Object.keys(schema.properties);
      setSchemaProperty(schema, name, structuredClone(schema.properties[name]));
      expect('required' in schema).toBe(false);
    });
  });

  describe('create and update of a flat property', () => {
    beforeEach(() => {
      getConfigEntityApi.mockReset();
      putConfigEntityApi.mockReset();
      putConfigEntityApi.mockResolvedValue({});
    });

    function written(): Record<string, any> {
      return (putConfigEntityApi.mock.calls[0][0] as any).entityData.objects[0]
        .schema;
    }

    test('create without a required setting on a type that has no list does not write an empty list', async () => {
      mockManagedConfig('alpha_usermeta', templateSchema('alpha_usermeta'));
      await createManagedObjectSchemaFlatProperty({
        type: 'alpha_usermeta',
        propertyName: 'custom_note',
        fields: { type: 'string', title: 'Note' },
        state: mockConfigState(),
      });
      expect('required' in written()).toBe(false);
      expect(written().properties.custom_note).not.toHaveProperty('required');
    });

    test('create without a required setting leaves the existing list as it was', async () => {
      mockManagedConfig('alpha_user', templateSchema('alpha_user'));
      await createManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_note',
        fields: { type: 'string' },
        state: mockConfigState(),
      });
      expect(written().required).toEqual([
        'userName',
        'givenName',
        'sn',
        'mail',
      ]);
    });

    test('create with required adds the name to the list (also when the type had none)', async () => {
      mockManagedConfig('alpha_usermeta', templateSchema('alpha_usermeta'));
      await createManagedObjectSchemaFlatProperty({
        type: 'alpha_usermeta',
        propertyName: 'custom_note',
        fields: { type: 'string', required: true },
        state: mockConfigState(),
      });
      expect(written().required).toEqual(['custom_note']);
    });

    test('create of a nested property without a required setting does not give the object property a list', async () => {
      mockManagedConfig('alpha_user', {
        properties: { profile: { type: 'object', properties: {} } },
      });
      await createManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'profile',
        fields: { type: 'number' },
        subProperty: 'seatCount',
        state: mockConfigState(),
      });
      expect(written().properties.profile).not.toHaveProperty('required');
      expect(written()).not.toHaveProperty('required');
    });

    test.each([
      [
        'userName',
        'a property the type requires, with no required key of its own',
      ],
      ['preferences', 'an object property that carries its own required array'],
      ['lastSync', 'another object property with its own required array'],
    ])(
      'update of %s (%s) leaves the required list of the type as it was',
      async (name) => {
        mockManagedConfig('alpha_user', templateSchema('alpha_user'));
        await updateManagedObjectSchemaFlatProperty({
          type: 'alpha_user',
          propertyName: name,
          changedFields: { title: 'Changed title' },
          state: mockConfigState(),
        });
        expect(written().required).toEqual([
          'userName',
          'givenName',
          'sn',
          'mail',
        ]);
      }
    );

    test('update with required true adds the name to the list', async () => {
      mockManagedConfig('alpha_user', templateSchema('alpha_user'));
      await updateManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'telephoneNumber',
        changedFields: { required: true },
        state: mockConfigState(),
      });
      expect(written().required).toEqual([
        'userName',
        'givenName',
        'sn',
        'mail',
        'telephoneNumber',
      ]);
    });

    test('update with required false removes the name from the list and nothing else', async () => {
      mockManagedConfig('alpha_user', templateSchema('alpha_user'));
      await updateManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'givenName',
        changedFields: { required: false },
        state: mockConfigState(),
      });
      expect(written()).toEqual({
        ...templateSchema('alpha_user'),
        required: ['userName', 'sn', 'mail'],
      });
    });
  });
});

/** The JSON-pointer-like paths at which two values differ. Objects, and arrays of objects of the same length, are walked; other arrays and scalars are leaves; a key present on one side only is reported at that key. */
function changedPaths(before: unknown, after: unknown, path = ''): string[] {
  const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .sort()
      .flatMap((key) =>
        key in before && key in after
          ? changedPaths(before[key], after[key], `${path}/${key}`)
          : [`${path}/${key}`]
      );
  }
  if (
    Array.isArray(before) &&
    Array.isArray(after) &&
    before.length === after.length &&
    before.every(isObject) &&
    after.every(isObject)
  ) {
    return before.flatMap((item, index) =>
      changedPaths(item, after[index], `${path}/${index}`)
    );
  }
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [path];
}

/** The paths of the objects and arrays that two values hold in common (the same object in both, not equal ones). */
function sharedObjects(a: unknown, b: unknown, path = ''): string[] {
  const isNode = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null;
  if (!isNode(a) || !isNode(b)) return [];
  if (a === b) return [path || '/'];
  return Object.keys(a).flatMap((key) =>
    key in b ? sharedObjects(a[key], b[key], `${path}/${key}`) : []
  );
}

/** The managed config entity as the config API returns it, holding one template type. */
function managedConfigOf(typeName: string): Record<string, any> {
  return {
    _id: 'managed',
    objects: [{ name: typeName, schema: templateSchema(typeName) }],
  };
}

/** The managed config entity the last write sent. */
function writtenManagedConfig(): Record<string, any> {
  return (putConfigEntityApi.mock.calls[0][0] as any).entityData;
}

describe('mergeManagedObjectSchemaPropertyFields and the update of a flat property', () => {
  const alphaUser = templateSchema('alpha_user').properties as Record<
    string,
    Record<string, unknown>
  >;

  /** A property exactly as the template holds it, a copy per call. */
  const prop = (name: string): Record<string, unknown> =>
    structuredClone(alphaUser[name]);

  /** A property with the keys the library models and several it does not (pattern, usageDescription, policies). */
  const statusProperty = (): Record<string, unknown> => ({
    type: 'string',
    title: 'Status',
    viewable: true,
    searchable: true,
    userEditable: false,
    returnByDefault: false,
    enum: ['active', 'retired'],
    enumTitles: ['Active', 'Retired'],
    default: 'active',
    pattern: '^[a-z]+$',
    usageDescription: 'keep me',
    isPersonal: false,
    policies: [{ policyId: 'valid', params: { x: 1 } }],
  });

  const tagsProperty = (
    items: Record<string, unknown> = { type: 'string', enum: ['a', 'b'] }
  ): Record<string, unknown> => ({
    type: 'array',
    title: 'Tags',
    viewable: true,
    userEditable: false,
    returnByDefault: false,
    usageDescription: 'keep me',
    items,
  });

  /**
   * The changed fields as the command line builds them (frodo-cli
   * `idm-schema-property-update`): every field is present and the ones the user
   * did not pass are `undefined`.
   */
  const cliShaped = (
    given: Partial<ManagedObjectSchemaPropertyFields>
  ): Partial<ManagedObjectSchemaPropertyFields> => ({
    type: undefined,
    array: undefined,
    title: undefined,
    description: undefined,
    required: undefined,
    searchable: undefined,
    userEditable: undefined,
    notViewable: undefined,
    returnByDefault: undefined,
    defaultValue: undefined,
    enumValues: undefined,
    enumTitles: undefined,
    onRetrieveScript: undefined,
    onStoreScript: undefined,
    deriveFromRelationship: undefined,
    deriveFields: undefined,
    flatten: undefined,
    ...given,
  });

  type Change = {
    name: string;
    property: () => Record<string, unknown>;
    propertyName: string;
    fields: Partial<ManagedObjectSchemaPropertyFields>;
    paths: string[];
  };

  /** One row per modelled field: only its own path differs afterwards. */
  const changes: Change[] = [
    {
      name: 'title',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { title: 'Login' },
      paths: ['/title'],
    },
    {
      name: 'description',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { description: 'Login name' },
      paths: ['/description'],
    },
    {
      name: 'description added where there was none',
      property: statusProperty,
      propertyName: 'status',
      fields: { description: 'The status' },
      paths: ['/description'],
    },
    {
      name: 'an empty description removes the key',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { description: '' },
      paths: ['/description'],
    },
    {
      name: 'searchable off',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { searchable: false },
      paths: ['/searchable'],
    },
    {
      name: 'searchable false where the key is absent writes false',
      property: () => prop('telephoneNumber'),
      propertyName: 'telephoneNumber',
      fields: { searchable: false },
      paths: ['/searchable'],
    },
    {
      name: 'userEditable off',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { userEditable: false },
      paths: ['/userEditable'],
    },
    {
      name: 'userEditable on',
      property: () => prop('accountStatus'),
      propertyName: 'accountStatus',
      fields: { userEditable: true },
      paths: ['/userEditable'],
    },
    {
      name: 'userEditable true where it already is writes nothing',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { userEditable: true },
      paths: [],
    },
    {
      name: 'returnByDefault on (the key was absent)',
      property: () => prop('givenName'),
      propertyName: 'givenName',
      fields: { returnByDefault: true },
      paths: ['/returnByDefault'],
    },
    {
      name: 'returnByDefault false where the key is absent writes nothing',
      property: () => prop('givenName'),
      propertyName: 'givenName',
      fields: { returnByDefault: false },
      paths: [],
    },
    {
      name: 'notViewable on',
      property: () => prop('userName'),
      propertyName: 'userName',
      fields: { notViewable: true },
      paths: ['/viewable'],
    },
    {
      name: 'notViewable off',
      property: () => prop('cn'),
      propertyName: 'cn',
      fields: { notViewable: false },
      paths: ['/viewable'],
    },
    {
      name: 'enum values with their titles',
      property: statusProperty,
      propertyName: 'status',
      fields: {
        enumValues: ['active', 'retired', 'new'],
        enumTitles: ['Active', 'Retired', 'New'],
      },
      paths: ['/enum', '/enumTitles'],
    },
    {
      name: 'enum values replaced by others of the same count',
      property: statusProperty,
      propertyName: 'status',
      fields: {
        enumValues: ['active', 'blocked'],
        enumTitles: ['Active', 'Blocked'],
      },
      paths: ['/enum', '/enumTitles'],
    },
    {
      name: 'enum values and titles emptied remove both keys',
      property: statusProperty,
      propertyName: 'status',
      fields: { enumValues: [], enumTitles: [] },
      paths: ['/enum', '/enumTitles'],
    },
    {
      name: 'default value',
      property: statusProperty,
      propertyName: 'status',
      fields: { defaultValue: 'retired' },
      paths: ['/default'],
    },
    {
      name: 'enum of an array property sits on its items',
      property: () => tagsProperty(),
      propertyName: 'tags',
      fields: { enumValues: ['a', 'b', 'c'] },
      paths: ['/items/enum'],
    },
    {
      name: 'default of an array property sits on its items',
      property: () => tagsProperty(),
      propertyName: 'tags',
      fields: { defaultValue: 'a' },
      paths: ['/items/default'],
    },
    {
      name: 'script: the source only (type and the rest of onStore stay)',
      property: () => prop('cn'),
      propertyName: 'cn',
      fields: { onStoreScript: 'object.cn' },
      paths: ['/onStore/source'],
    },
    {
      name: 'script cleared where onStore holds nothing the library does not model',
      property: () => prop('cn'),
      propertyName: 'cn',
      fields: { onStoreScript: '' },
      paths: ['/isVirtual', '/onStore'],
    },
    {
      name: 'derived fields change leaf-wise',
      property: () => prop('memberOfOrgIDs'),
      propertyName: 'memberOfOrgIDs',
      fields: { deriveFields: ['_id'] },
      paths: ['/queryConfig/referencedObjectFields'],
    },
    {
      name: 'flatten changes leaf-wise',
      property: () => prop('memberOfOrgIDs'),
      propertyName: 'memberOfOrgIDs',
      fields: { flatten: false },
      paths: ['/queryConfig/flattenProperties'],
    },
    {
      name: 'derived fields where queryConfig has no such key add only that key',
      property: () => prop('effectiveRoles'),
      propertyName: 'effectiveRoles',
      fields: { deriveFields: ['name'] },
      paths: ['/queryConfig/referencedObjectFields'],
    },
    {
      name: 'type changes the type only (the unmodelled pattern stays)',
      property: () => prop('telephoneNumber'),
      propertyName: 'telephoneNumber',
      fields: { type: 'number' },
      paths: ['/type'],
    },
    {
      name: 'a date type adds format only',
      property: statusProperty,
      propertyName: 'status',
      fields: { type: 'date' },
      paths: ['/format'],
    },
    {
      name: 'array on keeps the unmodelled keys on the node',
      property: () => prop('telephoneNumber'),
      propertyName: 'telephoneNumber',
      fields: { array: true },
      paths: ['/items', '/type'],
    },
    {
      name: 'array on moves default and enum to the items',
      property: statusProperty,
      propertyName: 'status',
      fields: { array: true },
      paths: ['/default', '/enum', '/enumTitles', '/items', '/type'],
    },
    {
      name: 'array off folds items that hold only modelled keys into the node',
      property: () => tagsProperty({ type: 'string', enum: ['a'] }),
      propertyName: 'tags',
      fields: { array: false },
      paths: ['/enum', '/items', '/type'],
    },
  ];

  describe('the pure merge', () => {
    test.each(changes)('$name', ({ property, propertyName, fields, paths }) => {
      const current = property();
      const merged = mergeManagedObjectSchemaPropertyFields(
        propertyName,
        current,
        fields
      );
      expect(changedPaths(current, merged)).toEqual(paths);
    });

    test('does not change the property it is given and returns another object', () => {
      const current = prop('cn');
      const copy = structuredClone(current);
      const merged = mergeManagedObjectSchemaPropertyFields('cn', current, {
        onStoreScript: 'object.cn',
        title: 'X',
      });
      expect(current).toEqual(copy);
      expect(merged).not.toBe(current);
      expect(merged.onStore).not.toBe(current.onStore);
    });

    test('the result shares no object with the property it is given', () => {
      for (const name of ['cn', 'effectiveRoles', 'preferences', 'userName']) {
        const current = prop(name);
        const merged = mergeManagedObjectSchemaPropertyFields(name, current, {
          description: 'X',
        });
        expect(sharedObjects(current, merged)).toEqual([]);
      }
    });

    test('keeps the key order of the current property', () => {
      const current = prop('userName');
      const merged = mergeManagedObjectSchemaPropertyFields(
        'userName',
        current,
        {
          title: 'X',
          returnByDefault: true,
        }
      );
      expect(Object.keys(merged).slice(0, Object.keys(current).length)).toEqual(
        Object.keys(current)
      );
      expect(Object.keys(merged)).toEqual([
        ...Object.keys(current),
        'returnByDefault',
      ]);
    });

    test('with no changed field returns a copy that equals the property', () => {
      for (const name of ['userName', 'cn', 'effectiveRoles', 'preferences']) {
        const current = prop(name);
        const merged = mergeManagedObjectSchemaPropertyFields(
          name,
          current,
          {}
        );
        expect(merged).toEqual(current);
      }
    });

    test('keeps unmodelled keys inside modelled keys: onStore, queryConfig, items', () => {
      const cn = mergeManagedObjectSchemaPropertyFields('cn', prop('cn'), {
        title: 'X',
      });
      expect(cn.onStore).toEqual(alphaUser.cn.onStore);
      expect(cn.onStore).not.toHaveProperty('globals');
      const roles = mergeManagedObjectSchemaPropertyFields(
        'effectiveRoles',
        prop('effectiveRoles'),
        { title: 'X' }
      );
      expect(roles.queryConfig).toEqual(alphaUser.effectiveRoles.queryConfig);
      expect(roles.items).toEqual({
        type: 'object',
        title: 'Effective Roles Items',
      });
    });

    test('keeps properties, order and required of an object property', () => {
      for (const name of ['preferences', 'lastSync']) {
        const merged = mergeManagedObjectSchemaPropertyFields(
          name,
          prop(name),
          {
            title: 'X',
          }
        );
        expect(merged.properties).toEqual(alphaUser[name].properties);
        expect(merged.order).toEqual(alphaUser[name].order);
        expect(merged.required).toEqual([]);
      }
    });

    test('a new title changes the title path and nothing else on every property of the template that the builder accepts', () => {
      const outcomes: Record<string, { changed: number; refused: number }> = {};
      const odd: string[] = [];
      for (const type of templateTypes) {
        const count = (outcomes[type.name] = { changed: 0, refused: 0 });
        for (const [name, current] of Object.entries<Record<string, unknown>>(
          type.schema.properties ?? {}
        )) {
          let merged: Record<string, unknown>;
          try {
            merged = mergeManagedObjectSchemaPropertyFields(name, current, {
              title: 'Changed title',
            });
          } catch (error) {
            count.refused++;
            if (!/Invalid property type/.test((error as Error).message)) {
              odd.push(`${type.name}.${name}: ${(error as Error).message}`);
            }
            continue;
          }
          count.changed++;
          const paths = changedPaths(current, merged);
          if (paths.join() !== '/title') {
            odd.push(`${type.name}.${name}: ${paths}`);
          }
        }
      }
      expect(odd).toEqual([]);
      // the 8 that the builder refuses are relationship properties and an array of arrays, refused as before
      expect(outcomes.alpha_user).toEqual({ changed: 62, refused: 8 });
    });

    test('the result shares no object with the property on every property of the template that the builder accepts', () => {
      const shared: string[] = [];
      for (const type of templateTypes) {
        for (const [name, current] of Object.entries<Record<string, unknown>>(
          type.schema.properties ?? {}
        )) {
          let merged: Record<string, unknown>;
          try {
            merged = mergeManagedObjectSchemaPropertyFields(name, current, {
              title: 'Changed title',
            });
          } catch {
            continue;
          }
          const paths = sharedObjects(current, merged);
          if (paths.length > 0) shared.push(`${type.name}.${name}: ${paths}`);
        }
      }
      expect(shared).toEqual([]);
    });

    describe('changed fields shaped as the command line builds them (every field present, the ones not passed undefined)', () => {
      test('a description alone changes the description path and nothing else, on every property of the template that the builder accepts', () => {
        const odd: string[] = [];
        let merges = 0;
        for (const type of templateTypes) {
          for (const [name, current] of Object.entries<Record<string, unknown>>(
            type.schema.properties ?? {}
          )) {
            let merged: Record<string, unknown>;
            try {
              merged = mergeManagedObjectSchemaPropertyFields(
                name,
                current,
                cliShaped({ description: 'Another description' })
              );
            } catch {
              continue;
            }
            merges++;
            const paths = changedPaths(current, merged);
            if (paths.join() !== '/description') {
              odd.push(`${type.name}.${name}: ${paths}`);
            }
          }
        }
        expect(odd).toEqual([]);
        expect(merges).toBeGreaterThan(150);
      });

      test('no field passed returns the property as it is', () => {
        for (const name of [
          'userName',
          'cn',
          'effectiveRoles',
          'preferences',
        ]) {
          const current = prop(name);
          expect(
            mergeManagedObjectSchemaPropertyFields(name, current, cliShaped({}))
          ).toEqual(current);
        }
      });

      test('an undefined title does not blank the title, undefined flags do not flip the flags, an undefined list does not empty the list', () => {
        const current = statusProperty();
        const merged = mergeManagedObjectSchemaPropertyFields(
          'status',
          current,
          cliShaped({ description: 'The status' })
        );
        expect(merged).toEqual({ ...current, description: 'The status' });
        expect(merged.title).toBe('Status');
        expect(merged.userEditable).toBe(false);
        expect(merged.searchable).toBe(true);
        expect(merged.enum).toEqual(['active', 'retired']);
      });

      test('the one field that is passed is applied as it is without the others', () => {
        const merged = mergeManagedObjectSchemaPropertyFields(
          'userName',
          prop('userName'),
          cliShaped({ searchable: false })
        );
        expect(changedPaths(prop('userName'), merged)).toEqual(['/searchable']);
      });
    });

    test('refuses to turn an array into a single value when its items hold keys the library does not model', () => {
      expect(() =>
        mergeManagedObjectSchemaPropertyFields(
          'tags',
          tagsProperty({ type: 'string', title: 'Tag' }),
          { array: false }
        )
      ).toThrow(/items.*title/);
      expect(() =>
        mergeManagedObjectSchemaPropertyFields(
          'effectiveRoles',
          prop('effectiveRoles'),
          { array: false }
        )
      ).toThrow(/items.*title/);
    });

    test('refuses to clear a script when its object holds keys the library does not model', () => {
      const current = { ...prop('cn') };
      current.onStore = {
        type: 'text/javascript',
        source: 'object.cn',
        note: 'kept',
      };
      expect(() =>
        mergeManagedObjectSchemaPropertyFields('cn', current, {
          onStoreScript: '',
        })
      ).toThrow(/onStore.*note/);
    });

    test('refuses to clear a script when an object inside it holds keys the library does not model', () => {
      const current = { ...prop('cn') };
      current.onStore = {
        type: 'text/javascript',
        globals: { helper: 'kept' },
        source: 'object.cn',
      };
      expect(() =>
        mergeManagedObjectSchemaPropertyFields('cn', current, {
          onStoreScript: '',
        })
      ).toThrow(/onStore.*globals\.helper/);
    });

    test('a key named like a member of every object counts as a key the library does not model', () => {
      const current = { ...prop('cn') };
      current.onStore = JSON.parse(
        '{"type":"text/javascript","source":"object.cn","constructor":"kept"}'
      );
      expect(() =>
        mergeManagedObjectSchemaPropertyFields('cn', current, {
          onStoreScript: '',
        })
      ).toThrow(/onStore.*constructor/);
    });

    test('still refuses a type the builder does not know, and mismatched enum titles', () => {
      expect(() =>
        mergeManagedObjectSchemaPropertyFields(
          'roles',
          { type: 'array', items: { type: 'relationship' } },
          { title: 'X' }
        )
      ).toThrow(/Invalid property type/);
      expect(() =>
        mergeManagedObjectSchemaPropertyFields('status', statusProperty(), {
          enumTitles: ['only one'],
        })
      ).toThrow(/enumTitles must have the same number/);
    });

    test('a property that cannot be rebuilt as it is can still be repaired by the change', () => {
      const broken = {
        ...statusProperty(),
        enumTitles: ['Active'],
      };
      const merged = mergeManagedObjectSchemaPropertyFields('status', broken, {
        enumTitles: ['Active', 'Retired'],
      });
      expect(merged.enumTitles).toEqual(['Active', 'Retired']);
      expect(merged.pattern).toBe('^[a-z]+$');
      expect(merged.policies).toEqual(statusProperty().policies);
    });
  });

  describe('updateManagedObjectSchemaFlatProperty writes what the merge returns', () => {
    beforeEach(() => {
      getConfigEntityApi.mockReset();
      putConfigEntityApi.mockReset();
      putConfigEntityApi.mockResolvedValue({});
    });

    async function update(
      typeName: string,
      propertyName: string,
      changedFields: Partial<ManagedObjectSchemaPropertyFields>,
      subProperty?: string
    ) {
      return updateManagedObjectSchemaFlatProperty({
        type: typeName,
        propertyName,
        changedFields,
        subProperty,
        state: mockConfigState(),
      });
    }

    const pathOf = (name: string, ...rest: string[]) =>
      ['/objects/0/schema/properties', name, ...rest].join('/');

    test('userName with a new title: the config sent differs from the config read in that one path, the required list included', async () => {
      const before = managedConfigOf('alpha_user');
      getConfigEntityApi.mockResolvedValue(structuredClone(before));
      await update('alpha_user', 'userName', { title: 'Login' });
      expect(changedPaths(before, writtenManagedConfig())).toEqual([
        pathOf('userName', 'title'),
      ]);
      expect(writtenManagedConfig().objects[0].schema.required).toEqual([
        'userName',
        'givenName',
        'sn',
        'mail',
      ]);
    });

    test.each(['preferences', 'lastSync'])(
      '%s with a new title keeps properties, order and its own required array, and the type list does not gain it',
      async (name) => {
        const before = managedConfigOf('alpha_user');
        getConfigEntityApi.mockResolvedValue(structuredClone(before));
        await update('alpha_user', name, { title: 'Changed' });
        expect(changedPaths(before, writtenManagedConfig())).toEqual([
          pathOf(name, 'title'),
        ]);
      }
    );

    test.each([
      ['cn', { description: 'Another description' }, 'description'],
      ['effectiveRoles', { description: 'Another description' }, 'description'],
      ['cn', { title: 'Another title' }, 'title'],
      ['effectiveRoles', { title: 'Another title' }, 'title'],
    ] as const)(
      '%s %j keeps onStore, queryConfig and items as they are',
      async (name, fields, key) => {
        const before = managedConfigOf('alpha_user');
        getConfigEntityApi.mockResolvedValue(structuredClone(before));
        await update('alpha_user', name, { ...fields });
        expect(changedPaths(before, writtenManagedConfig())).toEqual([
          pathOf(name, key),
        ]);
      }
    );

    test('returns the property as it was and the property as written', async () => {
      const before = managedConfigOf('alpha_user');
      getConfigEntityApi.mockResolvedValue(structuredClone(before));
      const { current, propertyData } = await update('alpha_user', 'userName', {
        title: 'Login',
      });
      expect(current).toEqual(alphaUser.userName);
      expect(propertyData).toEqual({ ...alphaUser.userName, title: 'Login' });
      expect(propertyData).toEqual(
        writtenManagedConfig().objects[0].schema.properties.userName
      );
      expect(propertyData).toEqual(
        mergeManagedObjectSchemaPropertyFields('userName', alphaUser.userName, {
          title: 'Login',
        })
      );
    });

    test('changed fields shaped as the command line builds them change only the named path in the config sent', async () => {
      const before = managedConfigOf('alpha_user');
      getConfigEntityApi.mockResolvedValue(structuredClone(before));
      await update(
        'alpha_user',
        'userName',
        cliShaped({ description: 'Login name' })
      );
      expect(changedPaths(before, writtenManagedConfig())).toEqual([
        pathOf('userName', 'description'),
      ]);
    });

    test('changed fields with a required that is not a boolean leave the list of the type alone', async () => {
      const list = ['userName', 'givenName', 'sn', 'mail'];
      for (const propertyName of ['userName', 'telephoneNumber']) {
        for (const junk of ['yes', null, 1, ['a']]) {
          putConfigEntityApi.mockClear();
          getConfigEntityApi.mockResolvedValue(managedConfigOf('alpha_user'));
          await update('alpha_user', propertyName, {
            required: junk as unknown as boolean,
          });
          expect(writtenManagedConfig().objects[0].schema.required).toEqual(
            list
          );
        }
      }
    });

    test('the updated property keeps its place among the properties of the type', async () => {
      const before = managedConfigOf('alpha_user');
      getConfigEntityApi.mockResolvedValue(structuredClone(before));
      await update('alpha_user', 'givenName', { title: 'First name' });
      expect(
        Object.keys(writtenManagedConfig().objects[0].schema.properties)
      ).toEqual(Object.keys(before.objects[0].schema.properties));
    });

    test('a property that order does not list is not added to order, and a type without order does not get one', async () => {
      const before = managedConfigOf('alpha_user');
      expect(before.objects[0].schema.order).not.toContain('aliasList');
      getConfigEntityApi.mockResolvedValue(structuredClone(before));
      await update('alpha_user', 'aliasList', { title: 'Aliases' });
      expect(writtenManagedConfig().objects[0].schema.order).toEqual(
        before.objects[0].schema.order
      );
      const unordered = {
        _id: 'managed',
        objects: [
          {
            name: 'custom',
            schema: { properties: { note: { type: 'string', title: 'Note' } } },
          },
        ],
      };
      putConfigEntityApi.mockClear();
      getConfigEntityApi.mockResolvedValue(structuredClone(unordered));
      await update('custom', 'note', { title: 'Remark' });
      expect(writtenManagedConfig().objects[0].schema).not.toHaveProperty(
        'order'
      );
    });

    test('a sub-property: only its own path changes, parents and siblings stay', async () => {
      const before = managedConfigOf('alpha_user');
      getConfigEntityApi.mockResolvedValue(structuredClone(before));
      await update(
        'alpha_user',
        'preferences',
        { title: 'Send updates' },
        'updates'
      );
      expect(changedPaths(before, writtenManagedConfig())).toEqual([
        pathOf('preferences', 'properties', 'updates', 'title'),
      ]);
    });

    test('an array turned into a single value over unmodelled items keys is refused and nothing is written', async () => {
      getConfigEntityApi.mockResolvedValue(managedConfigOf('alpha_user'));
      await expect(
        update('alpha_user', 'effectiveRoles', { array: false })
      ).rejects.toMatchObject({
        originalErrors: [
          expect.objectContaining({ message: expect.stringMatching(/items/) }),
        ],
      });
      expect(putConfigEntityApi).not.toHaveBeenCalled();
    });

    test('a script cleared over unmodelled keys is refused and nothing is written', async () => {
      const config = managedConfigOf('alpha_user');
      config.objects[0].schema.properties.cn.onStore.note = 'kept';
      getConfigEntityApi.mockResolvedValue(config);
      await expect(
        update('alpha_user', 'cn', { onStoreScript: '' })
      ).rejects.toMatchObject({
        originalErrors: [
          expect.objectContaining({
            message: expect.stringMatching(/onStore/),
          }),
        ],
      });
      expect(putConfigEntityApi).not.toHaveBeenCalled();
    });

    describe('the required setting', () => {
      const list = ['userName', 'givenName', 'sn', 'mail'];
      const typeList = () => writtenManagedConfig().objects[0].schema.required;
      const node = (name: string) =>
        writtenManagedConfig().objects[0].schema.properties[name];

      test('required true on a property the type already lists writes the node key and leaves the list', async () => {
        const before = managedConfigOf('alpha_user');
        getConfigEntityApi.mockResolvedValue(structuredClone(before));
        await update('alpha_user', 'userName', { required: true });
        expect(changedPaths(before, writtenManagedConfig())).toEqual([
          pathOf('userName', 'required'),
        ]);
        expect(node('userName').required).toBe(true);
        expect(typeList()).toEqual(list);
      });

      test('required true on another property adds it to the list and writes the node key', async () => {
        getConfigEntityApi.mockResolvedValue(managedConfigOf('alpha_user'));
        await update('alpha_user', 'telephoneNumber', { required: true });
        expect(typeList()).toEqual([...list, 'telephoneNumber']);
        expect(node('telephoneNumber').required).toBe(true);
      });

      test('required false removes the name from the list and does not add a node key', async () => {
        const before = managedConfigOf('alpha_user');
        getConfigEntityApi.mockResolvedValue(structuredClone(before));
        await update('alpha_user', 'userName', { required: false });
        expect(typeList()).toEqual(['givenName', 'sn', 'mail']);
        expect(node('userName')).toEqual(alphaUser.userName);
        expect(changedPaths(before, writtenManagedConfig())).toEqual([
          '/objects/0/schema/required',
        ]);
      });

      test('required false on a node that carries a boolean required sets that key to false and removes the name', async () => {
        const config = managedConfigOf('alpha_user');
        config.objects[0].schema.properties.sn.required = true;
        getConfigEntityApi.mockResolvedValue(config);
        await update('alpha_user', 'sn', { required: false });
        expect(node('sn').required).toBe(false);
        expect(typeList()).toEqual(['userName', 'givenName', 'mail']);
      });

      test('an unchanged node key required true leaves the list alone when another field changes', async () => {
        const config = managedConfigOf('alpha_user');
        config.objects[0].schema.required = ['mail'];
        config.objects[0].schema.properties.telephoneNumber.required = true;
        getConfigEntityApi.mockResolvedValue(config);
        await update('alpha_user', 'telephoneNumber', { title: 'Phone' });
        expect(typeList()).toEqual(['mail']);
        expect(node('telephoneNumber').required).toBe(true);
      });

      test('required true on an object property keeps its own array and adds the name to the list', async () => {
        getConfigEntityApi.mockResolvedValue(managedConfigOf('alpha_user'));
        await update('alpha_user', 'preferences', { required: true });
        expect(node('preferences').required).toEqual([]);
        expect(typeList()).toEqual([...list, 'preferences']);
      });

      test('required false on an object property removes it from the list and keeps its own array', async () => {
        const config = managedConfigOf('alpha_user');
        config.objects[0].schema.required = [...list, 'preferences'];
        getConfigEntityApi.mockResolvedValue(config);
        await update('alpha_user', 'preferences', { required: false });
        expect(node('preferences').required).toEqual([]);
        expect(typeList()).toEqual(list);
      });
    });
  });
});

describe('createManagedObjectSchemaFlatProperty / updateManagedObjectSchemaFlatProperty / removeManagedObjectSchemaFlatProperty', () => {
  beforeEach(() => {
    getConfigEntityApi.mockReset();
    putConfigEntityApi.mockReset();
    putConfigEntityApi.mockResolvedValue({});
  });

  test('creates a flat property and writes the updated type definition', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', { properties: {} });
    const result = await createManagedObjectSchemaFlatProperty({
      type: 'alpha_user',
      propertyName: 'custom_merchantId',
      fields: { type: 'string', title: 'Merchant ID' },
      state,
    });
    expect(result).toEqual(
      expect.objectContaining({ type: 'string', title: 'Merchant ID' })
    );
    expect(putConfigEntityApi).toHaveBeenCalledTimes(1);
    const written = (putConfigEntityApi.mock.calls[0][0] as any).entityData;
    expect(written.objects[0].schema.properties.custom_merchantId).toEqual(
      expect.objectContaining({ type: 'string' })
    );
  });

  test('refuses to create a property that already exists', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', {
      properties: { custom_merchantId: { type: 'string' } },
    });
    await expect(
      createManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_merchantId',
        fields: { type: 'string' },
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/already exists/),
        }),
      ],
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });

  test('refuses to create a property deriving from a relationship that does not exist', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', { properties: {} });
    await expect(
      createManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_crewNames',
        fields: {
          type: 'string',
          array: true,
          deriveFromRelationship: ['memberOfOrg'],
        },
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/not a relationship property/),
        }),
      ],
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });

  test('refuses to create a property deriving from a non-relationship sibling property', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', {
      properties: { memberOfOrg: { type: 'string' } },
    });
    await expect(
      createManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_crewNames',
        fields: {
          type: 'string',
          array: true,
          deriveFromRelationship: ['memberOfOrg'],
        },
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/not a relationship property/),
        }),
      ],
    });
  });

  test('creates a relationship-derived virtual property when the relationship exists', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', {
      properties: { memberOfOrg: { type: 'relationship' } },
    });
    const result = await createManagedObjectSchemaFlatProperty({
      type: 'alpha_user',
      propertyName: 'memberOfOrgIDs',
      fields: {
        type: 'string',
        array: true,
        deriveFromRelationship: ['memberOfOrg'],
        deriveFields: ['_id'],
        flatten: true,
      },
      state,
    });
    expect(result.isVirtual).toBe(true);
    expect(putConfigEntityApi).toHaveBeenCalledTimes(1);
  });

  test('creates a nested property via subProperty, requiring the parent to be type object', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', {
      properties: { profile: { type: 'object', properties: {} } },
    });
    const result = await createManagedObjectSchemaFlatProperty({
      type: 'alpha_user',
      propertyName: 'profile',
      fields: { type: 'number', title: 'Seat Count' },
      subProperty: 'seatCount',
      state,
    });
    expect(result).toEqual(
      expect.objectContaining({ type: 'number', title: 'Seat Count' })
    );
    const written = (putConfigEntityApi.mock.calls[0][0] as any).entityData;
    expect(
      written.objects[0].schema.properties.profile.properties.seatCount
    ).toEqual(expect.objectContaining({ type: 'number' }));
  });

  test('updates only the explicitly-changed fields, leaving the rest as-is', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', {
      properties: {
        custom_status: {
          type: 'string',
          title: 'Status',
          searchable: true,
          enum: ['active', 'retired'],
        },
      },
    });
    const { current, propertyData } =
      await updateManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_status',
        changedFields: { title: 'Account Status' },
        state,
      });
    expect(current.title).toBe('Status');
    expect(propertyData.title).toBe('Account Status');
    // untouched fields survive the merge
    expect(propertyData.searchable).toBe(true);
    expect(propertyData.enum).toEqual(['active', 'retired']);
    expect(putConfigEntityApi).toHaveBeenCalledTimes(1);
  });

  test('refuses to update a property that does not exist', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', { properties: {} });
    await expect(
      updateManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_missing',
        changedFields: { title: 'Whatever' },
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/not found/),
        }),
      ],
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });

  test('removes an existing property and returns its prior definition', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', {
      properties: { custom_status: { type: 'string', title: 'Status' } },
      required: ['custom_status'],
      order: ['custom_status'],
    });
    const removed = await removeManagedObjectSchemaFlatProperty({
      type: 'alpha_user',
      propertyName: 'custom_status',
      state,
    });
    expect(removed).toEqual(
      expect.objectContaining({ type: 'string', title: 'Status' })
    );
    const written = (putConfigEntityApi.mock.calls[0][0] as any).entityData;
    expect(written.objects[0].schema.properties.custom_status).toBeUndefined();
    expect(written.objects[0].schema.required).not.toContain('custom_status');
    expect(written.objects[0].schema.order).not.toContain('custom_status');
  });

  test('refuses to remove a property that does not exist', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_user', { properties: {} });
    await expect(
      removeManagedObjectSchemaFlatProperty({
        type: 'alpha_user',
        propertyName: 'custom_missing',
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/not found/),
        }),
      ],
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });
});

describe('buildManagedObjectTypeSchema', () => {
  test('seeds a minimal type schema with a populated order array and a default icon', () => {
    const typeConfig = buildManagedObjectTypeSchema('alpha_widget', {
      title: 'Widget',
    });
    expect(typeConfig.name).toBe('alpha_widget');
    expect(typeConfig.schema).toEqual(
      expect.objectContaining({
        title: 'Widget',
        'mat-icon': 'widgets',
        type: 'object',
        properties: { _id: { type: 'string', title: 'Id' } },
        order: ['_id'],
        required: [],
      })
    );
    expect((typeConfig.schema as any).description).toBeUndefined();
  });

  test('uses the given icon and description when passed', () => {
    const typeConfig = buildManagedObjectTypeSchema('alpha_widget', {
      title: 'Widget',
      icon: 'directions_boat',
      description: 'A hovercraft owned by the fleet',
    });
    expect(typeConfig.schema['mat-icon']).toBe('directions_boat');
    expect((typeConfig.schema as any).description).toBe(
      'A hovercraft owned by the fleet'
    );
  });
});

describe('createManagedObjectType / updateManagedObjectType / removeManagedObjectType', () => {
  beforeEach(() => {
    getConfigEntityApi.mockReset();
    putConfigEntityApi.mockReset();
    putConfigEntityApi.mockResolvedValue({});
  });

  test('creates a new managed object type and writes its seeded schema', async () => {
    const state = mockConfigState();
    getConfigEntityApi.mockResolvedValue({ _id: 'managed', objects: [] });
    const written = await createManagedObjectType({
      type: 'alpha_widget',
      fields: { title: 'Widget', icon: 'directions_boat' },
      state,
    });
    expect(written).toEqual(
      expect.objectContaining({
        title: 'Widget',
        'mat-icon': 'directions_boat',
      })
    );
    expect(putConfigEntityApi).toHaveBeenCalledTimes(1);
    const writtenEntity = (putConfigEntityApi.mock.calls[0][0] as any)
      .entityData;
    expect(
      writtenEntity.objects.some((o: any) => o.name === 'alpha_widget')
    ).toBe(true);
  });

  test('refuses to create a type that already exists', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_widget', { title: 'Widget' });
    await expect(
      createManagedObjectType({
        type: 'alpha_widget',
        fields: { title: 'Widget' },
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/already exists/),
        }),
      ],
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });

  test('updates only the explicitly-changed fields, leaving the rest as-is', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_widget', {
      title: 'Widget',
      'mat-icon': 'widgets',
      description: 'Original description',
    });
    const { current, proposed } = await updateManagedObjectType({
      type: 'alpha_widget',
      changedFields: { title: 'Widget (Updated)' },
      state,
    });
    expect(current).toEqual({
      title: 'Widget',
      icon: 'widgets',
      description: 'Original description',
    });
    expect(proposed).toEqual({
      title: 'Widget (Updated)',
      icon: 'widgets',
      description: 'Original description',
    });
    expect(putConfigEntityApi).toHaveBeenCalledTimes(1);
    const writtenEntity = (putConfigEntityApi.mock.calls[0][0] as any)
      .entityData;
    const writtenType = writtenEntity.objects.find(
      (o: any) => o.name === 'alpha_widget'
    );
    expect(writtenType.schema.title).toBe('Widget (Updated)');
    expect(writtenType.schema['mat-icon']).toBe('widgets');
  });

  test('refuses to update a type that does not exist', async () => {
    const state = mockConfigState();
    getConfigEntityApi.mockResolvedValue({ _id: 'managed', objects: [] });
    await expect(
      updateManagedObjectType({
        type: 'alpha_missing',
        changedFields: { title: 'Whatever' },
        state,
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error updating managed object type/),
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });

  test('removes an existing managed object type', async () => {
    const state = mockConfigState();
    mockManagedConfig('alpha_widget', { title: 'Widget' });
    await removeManagedObjectType({ type: 'alpha_widget', state });
    expect(putConfigEntityApi).toHaveBeenCalledTimes(1);
    const writtenEntity = (putConfigEntityApi.mock.calls[0][0] as any)
      .entityData;
    expect(
      writtenEntity.objects.some((o: any) => o.name === 'alpha_widget')
    ).toBe(false);
  });

  test('refuses to remove a type that does not exist', async () => {
    const state = mockConfigState();
    getConfigEntityApi.mockResolvedValue({ _id: 'managed', objects: [] });
    await expect(
      removeManagedObjectType({ type: 'alpha_missing', state })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error removing managed object type/),
    });
    expect(putConfigEntityApi).not.toHaveBeenCalled();
  });
});

/** A one-sided (no reverse configured) relationship property, as the v2 API would return it. */
function oneSidedRelationshipProperty(): Record<string, unknown> {
  return {
    id: 'agent',
    type: 'relationship',
    title: 'Agent',
    viewable: true,
    userEditable: false,
    returnByDefault: false,
    resourceCollection: [
      {
        label: 'Agent',
        notify: false,
        path: 'managed/alpha_aiagent',
        query: { fields: ['_id'], queryFilter: 'true' },
      },
    ],
    reverseRelationship: false,
    validate: true,
    notifySelf: false,
  };
}

/** The forward side of a bidirectional pair, referencing 'privileges' on 'alpha_aiagentprivilege'. */
function forwardRelationshipProperty(): Record<string, unknown> {
  return {
    ...oneSidedRelationshipProperty(),
    reverseRelationship: true,
    reversePropertyName: 'privileges',
  };
}

/** The reverse (to-many) side of that same bidirectional pair, on 'alpha_aiagent', pointing back at 'alpha_aiagentprivilege'. */
function reverseRelationshipProperty(): Record<string, unknown> {
  return {
    type: 'array',
    title: 'Privileges',
    viewable: true,
    userEditable: false,
    returnByDefault: false,
    items: {
      id: 'privileges',
      type: 'relationship',
      resourceCollection: [
        {
          label: 'Privileges',
          notify: false,
          path: 'managed/alpha_aiagentprivilege',
          query: { fields: [], queryFilter: 'true' },
        },
      ],
      reverseRelationship: true,
      reversePropertyName: 'agent',
      validate: true,
      notifySelf: false,
    },
  };
}

describe('buildManagedObjectSchemaRelationshipPropertyPayload', () => {
  test('builds a single (non-many) relationship', () => {
    const payload = buildManagedObjectSchemaRelationshipPropertyPayload(
      'agent',
      { targetObject: 'alpha_aiagent', queryFields: ['_id'] }
    );
    expect(payload.type).toBe('relationship');
    expect(payload.title).toBe('Agent');
    expect(payload.viewable).toBe(true);
    expect((payload.resourceCollection as any[])[0]).toEqual(
      expect.objectContaining({ path: 'managed/alpha_aiagent' })
    );
  });

  test('wraps a many relationship under items with an "Items" title', () => {
    const payload = buildManagedObjectSchemaRelationshipPropertyPayload(
      'privileges',
      { targetObject: 'alpha_aiagentprivilege', many: true, queryFields: [] }
    );
    expect(payload.type).toBe('array');
    expect(payload.title).toBe('Privileges');
    expect((payload.items as any).title).toBe('Privileges Items');
    expect((payload.items as any).type).toBe('relationship');
  });

  test('embeds a reverse-property descriptor when reverse is given', () => {
    const payload = buildManagedObjectSchemaRelationshipPropertyPayload(
      'agent',
      { targetObject: 'alpha_aiagentprivilege', queryFields: ['_id'] },
      { propertyName: 'privileges', many: true, queryFields: [] }
    );
    const resourceCollection = (payload.resourceCollection as any[])[0];
    expect(resourceCollection.reverseProperty).toEqual(
      expect.objectContaining({ type: 'array' })
    );
  });
});

describe('extractManagedObjectSchemaRelationshipPropertyFields', () => {
  test('round-trips a single relationship property', () => {
    const extracted = extractManagedObjectSchemaRelationshipPropertyFields(
      oneSidedRelationshipProperty()
    );
    expect(extracted.targetObject).toBe('alpha_aiagent');
    expect(extracted.many).toBe(false);
    expect(extracted.title).toBe('Agent');
    expect(extracted.reversePropertyName).toBeUndefined();
  });

  test('round-trips a many (array) relationship property', () => {
    const extracted = extractManagedObjectSchemaRelationshipPropertyFields(
      reverseRelationshipProperty()
    );
    expect(extracted.many).toBe(true);
    expect(extracted.targetObject).toBe('alpha_aiagentprivilege');
    expect(extracted.reversePropertyName).toBe('agent');
  });
});

describe('toManagedObjectSchemaRelationshipReverseFields', () => {
  test('maps extracted fields into the reverse-descriptor shape', () => {
    const fields = extractManagedObjectSchemaRelationshipPropertyFields(
      forwardRelationshipProperty()
    );
    const reverse = toManagedObjectSchemaRelationshipReverseFields(
      'agent',
      fields
    );
    expect(reverse).toEqual({
      propertyName: 'agent',
      many: false,
      queryFields: ['_id'],
      title: 'Agent',
      description: undefined,
    });
  });
});

describe('inferManagedObjectSchemaRelationshipReverseIdentity', () => {
  test('returns null when no reverse is configured', () => {
    expect(
      inferManagedObjectSchemaRelationshipReverseIdentity(
        oneSidedRelationshipProperty()
      )
    ).toBeNull();
  });

  test('infers the reverse type/property name from a configured reverse', () => {
    expect(
      inferManagedObjectSchemaRelationshipReverseIdentity(
        forwardRelationshipProperty()
      )
    ).toEqual({ type: 'alpha_aiagent', propertyName: 'privileges' });
  });
});

describe('readManagedObjectSchemaRelationshipPropertyOrNull', () => {
  beforeEach(() => {
    getManagedObjectSchemaPropertyApi.mockReset();
  });

  test('returns the property when found', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockResolvedValue(
      oneSidedRelationshipProperty()
    );
    const result = await readManagedObjectSchemaRelationshipPropertyOrNull({
      type: 'alpha_aiagentprivilege',
      propertyName: 'agent',
      state,
    });
    expect(result).toEqual(oneSidedRelationshipProperty());
  });

  test('returns null on a 404', async () => {
    const state = mockConfigState();
    const notFound: any = new Error('not found');
    notFound.response = { status: 404 };
    getManagedObjectSchemaPropertyApi.mockRejectedValue(notFound);
    const result = await readManagedObjectSchemaRelationshipPropertyOrNull({
      type: 'alpha_aiagentprivilege',
      propertyName: 'missing',
      state,
    });
    expect(result).toBeNull();
  });

  test('propagates a non-404 failure', async () => {
    const state = mockConfigState();
    const serverError: any = new Error('server error');
    serverError.response = { status: 500 };
    getManagedObjectSchemaPropertyApi.mockRejectedValue(serverError);
    await expect(
      readManagedObjectSchemaRelationshipPropertyOrNull({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        state,
      })
    ).rejects.toThrow();
  });
});

describe('createManagedObjectSchemaRelationshipProperty / updateManagedObjectSchemaRelationshipProperty / removeManagedObjectSchemaRelationshipProperty', () => {
  beforeEach(() => {
    getManagedObjectSchemaPropertyApi.mockReset();
    putManagedObjectSchemaPropertyApi.mockReset();
    putManagedObjectSchemaPropertyApi.mockResolvedValue({});
    deleteManagedObjectSchemaPropertyApi.mockReset();
    deleteManagedObjectSchemaPropertyApi.mockResolvedValue({});
  });

  function notFoundError(): any {
    const error: any = new Error('not found');
    error.response = { status: 404 };
    return error;
  }

  test('creates a one-sided relationship with no reverse', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockRejectedValue(notFoundError());
    const written = await createManagedObjectSchemaRelationshipProperty({
      type: 'alpha_aiagentprivilege',
      propertyName: 'agent',
      fields: { targetObject: 'alpha_aiagent', queryFields: ['_id'] },
      state,
    });
    expect(written).toEqual(
      expect.objectContaining({ type: 'relationship', title: 'Agent' })
    );
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
      })
    );
  });

  test('refuses to create a relationship that already exists', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockResolvedValue(
      oneSidedRelationshipProperty()
    );
    await expect(
      createManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        fields: { targetObject: 'alpha_aiagent', queryFields: ['_id'] },
        state,
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error creating relationship/),
    });
    expect(putManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test('refuses to create with a reverse property that already exists', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'privileges') {
        return reverseRelationshipProperty();
      }
      throw notFoundError();
    });
    await expect(
      createManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        fields: { targetObject: 'alpha_aiagent', queryFields: ['_id'] },
        reverse: { propertyName: 'privileges', many: true, queryFields: [] },
        state,
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error creating relationship/),
    });
    expect(putManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test('creates a bidirectional relationship, embedding the reverse descriptor in the forward write only', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockRejectedValue(notFoundError());
    const written = await createManagedObjectSchemaRelationshipProperty({
      type: 'alpha_aiagentprivilege',
      propertyName: 'agent',
      fields: { targetObject: 'alpha_aiagent', queryFields: ['_id'] },
      reverse: { propertyName: 'privileges', many: true, queryFields: [] },
      state,
    });
    expect(written.reverseRelationship).toBe(true);
    expect(written.reversePropertyName).toBe('privileges');
    const resourceCollection = (written.resourceCollection as any[])[0];
    expect(resourceCollection.reverseProperty).toBeDefined();
    // The server auto-creates the reverse side -- only one write happens here.
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
  });

  test('updates only the explicitly-changed fields on a one-sided relationship', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockResolvedValue(
      oneSidedRelationshipProperty()
    );
    const { forward, reverse } =
      await updateManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        changedFields: { title: 'Agent (Updated)' },
        state,
      });
    expect(forward.title).toBe('Agent (Updated)');
    expect(reverse).toBeUndefined();
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
  });

  test('refuses to update a relationship that does not exist', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockRejectedValue(notFoundError());
    await expect(
      updateManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'missing',
        changedFields: { title: 'Whatever' },
        state,
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error updating relationship/),
    });
    expect(putManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test('re-supplies the reverse descriptor on a bidirectional property even without withReverse', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'agent') return forwardRelationshipProperty();
      if (args.propertyName === 'privileges')
        return reverseRelationshipProperty();
      throw notFoundError();
    });
    const { forward, reverse } =
      await updateManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        changedFields: { title: 'Agent (Updated)' },
        state,
      });
    expect(forward.title).toBe('Agent (Updated)');
    const resourceCollection = (forward.resourceCollection as any[])[0];
    expect(resourceCollection.reverseProperty).toBeDefined();
    // withReverse wasn't passed -- only the forward side is written.
    expect(reverse).toBeUndefined();
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
  });

  test('refuses --with-reverse when no reverse is configured', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockResolvedValue(
      oneSidedRelationshipProperty()
    );
    await expect(
      updateManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        changedFields: { title: 'Whatever' },
        withReverse: true,
        state,
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error updating relationship/),
    });
    expect(putManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test('withReverse updates both sides', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'agent') return forwardRelationshipProperty();
      if (args.propertyName === 'privileges')
        return reverseRelationshipProperty();
      throw notFoundError();
    });
    const { forward, reverse } =
      await updateManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        changedFields: { title: 'Agent (Updated)' },
        withReverse: true,
        state,
      });
    expect(forward.title).toBe('Agent (Updated)');
    expect(reverse?.type).toBe('alpha_aiagent');
    expect(reverse?.propertyName).toBe('privileges');
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(2);
  });

  test('reports a partial failure when the forward write succeeds but the reverse write fails', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'agent') return forwardRelationshipProperty();
      if (args.propertyName === 'privileges')
        return reverseRelationshipProperty();
      throw notFoundError();
    });
    putManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'privileges') {
        throw new Error('reverse write failed');
      }
      return {};
    });
    await expect(
      updateManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        changedFields: { title: 'Agent (Updated)' },
        withReverse: true,
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(
            /but failed to update its reverse relationship/
          ),
        }),
      ],
    });
    // The forward write was attempted (and succeeded) before the reverse failure.
    expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledWith(
      expect.objectContaining({ propertyName: 'agent' })
    );
  });

  test('removes a one-sided relationship', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockResolvedValue(
      oneSidedRelationshipProperty()
    );
    const { current, reverse } =
      await removeManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        state,
      });
    expect(current).toEqual(oneSidedRelationshipProperty());
    expect(reverse).toBeUndefined();
    expect(deleteManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
  });

  test('refuses to remove a relationship that does not exist', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockRejectedValue(notFoundError());
    await expect(
      removeManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'missing',
        state,
      })
    ).rejects.toMatchObject({
      message: expect.stringMatching(/Error removing relationship/),
    });
    expect(deleteManagedObjectSchemaPropertyApi).not.toHaveBeenCalled();
  });

  test('withReverse deletes the reverse side first, then the forward side', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'agent') return forwardRelationshipProperty();
      if (args.propertyName === 'privileges')
        return reverseRelationshipProperty();
      throw notFoundError();
    });
    const deleteOrder: string[] = [];
    deleteManagedObjectSchemaPropertyApi.mockImplementation(
      async (args: any) => {
        deleteOrder.push(args.propertyName);
        return {};
      }
    );
    const { current, reverse } =
      await removeManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        withReverse: true,
        state,
      });
    expect(current).toEqual(forwardRelationshipProperty());
    expect(reverse?.type).toBe('alpha_aiagent');
    expect(reverse?.propertyName).toBe('privileges');
    expect(deleteOrder).toEqual(['privileges', 'agent']);
  });

  test('treats a 404 on the forward delete after a successful withReverse reverse delete as success (cascade)', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'agent') return forwardRelationshipProperty();
      if (args.propertyName === 'privileges')
        return reverseRelationshipProperty();
      throw notFoundError();
    });
    deleteManagedObjectSchemaPropertyApi.mockImplementation(
      async (args: any) => {
        if (args.propertyName === 'agent') {
          throw notFoundError();
        }
        return {};
      }
    );
    await expect(
      removeManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        withReverse: true,
        state,
      })
    ).resolves.toEqual(
      expect.objectContaining({ current: forwardRelationshipProperty() })
    );
  });

  test('does not attempt the forward delete when the reverse delete fails', async () => {
    const state = mockConfigState();
    getManagedObjectSchemaPropertyApi.mockImplementation(async (args: any) => {
      if (args.propertyName === 'agent') return forwardRelationshipProperty();
      if (args.propertyName === 'privileges')
        return reverseRelationshipProperty();
      throw notFoundError();
    });
    deleteManagedObjectSchemaPropertyApi.mockImplementation(
      async (args: any) => {
        if (args.propertyName === 'privileges') {
          throw new Error('reverse delete failed');
        }
        return {};
      }
    );
    await expect(
      removeManagedObjectSchemaRelationshipProperty({
        type: 'alpha_aiagentprivilege',
        propertyName: 'agent',
        withReverse: true,
        state,
      })
    ).rejects.toMatchObject({
      originalErrors: [
        expect.objectContaining({
          message: expect.stringMatching(/was left untouched/),
        }),
      ],
    });
    expect(deleteManagedObjectSchemaPropertyApi).not.toHaveBeenCalledWith(
      expect.objectContaining({ propertyName: 'agent' })
    );
  });
});

describe('mergeManagedObjectSchemaRelationshipPropertyFields and the update of a relationship property', () => {
  type TemplateProperties = Record<string, Record<string, any>>;

  /** The properties of one template type, a copy per call. */
  const propertiesOf = (typeName: string): TemplateProperties =>
    templateSchema(typeName).properties as TemplateProperties;

  /** One template property, a copy per call. */
  const property = (typeName: string, name: string): Record<string, any> =>
    propertiesOf(typeName)[name];

  /** The reverse side of a template relationship, as the update reads it (undefined when the property has none the library can infer). */
  function reverseOf(current: Record<string, any>) {
    const identity =
      inferManagedObjectSchemaRelationshipReverseIdentity(current);
    return identity
      ? property(identity.type, identity.propertyName)
      : undefined;
  }

  const coreOf = (p: Record<string, any>) => (p.type === 'array' ? p.items : p);

  /** Where the re-supplied descriptor of the reverse side sits in a body. */
  const descriptorPath = (p: Record<string, any>) =>
    `${p.type === 'array' ? '/items' : ''}/resourceCollection/0/reverseProperty`;

  type Rel = { typeName: string; name: string };
  const allRelationships: Rel[] = templateTypes.flatMap((t) =>
    Object.entries<Record<string, any>>(t.schema.properties ?? {})
      .filter(([, p]) => coreOf(p).type === 'relationship')
      .map(([name]) => ({ typeName: t.name, name }))
  );

  /**
   * The changed fields as the command line builds them (frodo-cli
   * `idm-schema-relationship-update`): every field is present and the ones the
   * user did not pass are `undefined`.
   */
  const cliShaped = (
    given: Partial<ManagedObjectSchemaRelationshipPropertyFields>
  ): Partial<ManagedObjectSchemaRelationshipPropertyFields> => ({
    targetObject: undefined,
    many: undefined,
    queryFields: undefined,
    title: undefined,
    description: undefined,
    label: undefined,
    queryFilter: undefined,
    sortKeys: undefined,
    notify: undefined,
    notifySelf: undefined,
    searchable: undefined,
    userEditable: undefined,
    notViewable: undefined,
    notValidate: undefined,
    returnByDefault: undefined,
    reversePropertyName: undefined,
    ...given,
  });

  const merge = (
    typeName: string,
    name: string,
    changedFields: Partial<ManagedObjectSchemaRelationshipPropertyFields>,
    withReverse = false
  ) => {
    const current = property(typeName, name);
    return mergeManagedObjectSchemaRelationshipPropertyFields(
      name,
      current,
      changedFields,
      reverseOf(current),
      withReverse
    );
  };

  describe('the pure merge, forward side', () => {
    test('the template holds 31 relationship properties, 28 with a reverse side the library can infer', () => {
      expect(allRelationships).toHaveLength(31);
      expect(
        allRelationships.filter(
          ({ typeName, name }) =>
            reverseOf(property(typeName, name)) !== undefined
        )
      ).toHaveLength(28);
    });

    test('a new description changes the description and the descriptor of the reverse side on every relationship of the template', () => {
      const odd: string[] = [];
      for (const { typeName, name } of allRelationships) {
        const current = property(typeName, name);
        const { forward, reverse } = merge(typeName, name, {
          description: 'Changed description',
        });
        const expected = ['/description'];
        if (reverseOf(current)) expected.push(descriptorPath(current));
        const paths = changedPaths(current, forward);
        if (paths.join() !== expected.join()) {
          odd.push(`${typeName}.${name}: ${paths}`);
        }
        if (JSON.stringify(forward).includes('managed/undefined')) {
          odd.push(`${typeName}.${name}: managed/undefined`);
        }
        if (reverse !== undefined) odd.push(`${typeName}.${name}: reverse`);
      }
      expect(odd).toEqual([]);
    });

    describe('changed fields shaped as the command line builds them (every field present, the ones not passed undefined)', () => {
      test('a description alone changes the description and the descriptor on every relationship of the template, to-many ones stay to-many', () => {
        const odd: string[] = [];
        for (const { typeName, name } of allRelationships) {
          const current = property(typeName, name);
          const { forward } = merge(
            typeName,
            name,
            cliShaped({ description: 'Changed description' })
          );
          const expected = ['/description'];
          if (reverseOf(current)) expected.push(descriptorPath(current));
          const paths = changedPaths(current, forward);
          if (paths.join() !== expected.join()) {
            odd.push(`${typeName}.${name}: ${paths}`);
          }
          if (forward.type !== current.type) {
            odd.push(`${typeName}.${name}: type ${forward.type}`);
          }
        }
        expect(odd).toEqual([]);
      });

      test('a label alone changes the label and the descriptor, an undefined description does not blank the description', () => {
        const current = property('alpha_user', 'roles');
        expect(current.description).toBeTruthy();
        const { forward } = merge(
          'alpha_user',
          'roles',
          cliShaped({ label: 'Another label' })
        );
        expect(changedPaths(current, forward)).toEqual([
          '/items/resourceCollection/0/label',
          '/items/resourceCollection/0/reverseProperty',
        ]);
        expect(forward.description).toBe(current.description);
      });

      test('no field passed changes the descriptor at most', () => {
        for (const { typeName, name } of allRelationships) {
          const current = property(typeName, name);
          const { forward } = merge(typeName, name, cliShaped({}));
          expect(changedPaths(current, forward)).toEqual(
            reverseOf(current) ? [descriptorPath(current)] : []
          );
        }
      });

      test('with the reverse side both bodies change only the named field and their descriptor', () => {
        const roles = property('alpha_user', 'roles');
        const members = property('alpha_role', 'members');
        const { forward, reverse } =
          mergeManagedObjectSchemaRelationshipPropertyFields(
            'roles',
            roles,
            cliShaped({ description: 'Changed text' }),
            members,
            true
          );
        expect(changedPaths(roles, forward)).toEqual([
          '/description',
          '/items/resourceCollection/0/reverseProperty',
        ]);
        expect(changedPaths(members, reverse)).toEqual([
          '/description',
          '/items/resourceCollection/0/reverseProperty',
        ]);
      });
    });

    test('alpha_user.roles keeps the grant type, the temporal constraints flag and the conditional association', () => {
      const current = property('alpha_user', 'roles');
      const { forward } = merge('alpha_user', 'roles', { description: 'X' });
      expect(forward.relationshipGrantTemporalConstraintsEnforced).toBe(true);
      expect(
        forward.items.properties._refProperties.properties._grantType
      ).toEqual(current.items.properties._refProperties.properties._grantType);
      expect(
        forward.items.resourceCollection[0].conditionalAssociationField
      ).toBe('condition');
      expect(changedPaths(current, forward)).toEqual([
        '/description',
        '/items/resourceCollection/0/reverseProperty',
      ]);
    });

    test('the server id (a URN) of the property and of its items stays', () => {
      const current = property('alpha_user', 'roles');
      const { forward } = merge('alpha_user', 'roles', { description: 'X' });
      expect(forward.id).toBe(current.id);
      expect(forward.items.id).toBe(current.items.id);
      expect(forward.id).toMatch(/^urn:jsonschema:/);
    });

    test('a target that is not a managed type is not rewritten to managed/undefined', () => {
      const { forward } = merge('alpha_user', 'authzRoles', {
        description: 'X',
        queryFields: ['name', 'description'],
      });
      expect(forward.items.resourceCollection[0].path).toBe('internal/role');
      expect(forward.items.resourceCollection[0].query.fields).toEqual([
        'name',
        'description',
      ]);
      expect(
        changedPaths(property('alpha_user', 'authzRoles'), forward)
      ).toEqual(['/description', '/items/resourceCollection/0/query/fields']);
    });

    test('a second entry of the resource collection is kept as it is', () => {
      const current = property('teammember', 'authzRoles');
      const { forward } = merge('teammember', 'authzRoles', {
        queryFields: ['_id'],
      });
      expect(forward.items.resourceCollection).toHaveLength(2);
      expect(forward.items.resourceCollection[1]).toEqual(
        current.items.resourceCollection[1]
      );
      expect(changedPaths(current, forward)).toEqual([
        '/items/resourceCollection/0/query/fields',
      ]);
    });

    test.each([
      ['alpha_user', 'ownerOfOrg', 'policies'],
      ['alpha_role', 'assignments', 'notifyRelationships'],
      ['alpha_organization', 'parent', 'notifyRelationships'],
    ])('%s.%s keeps %s', (typeName, name, key) => {
      const current = property(typeName, name);
      const { forward } = merge(typeName, name, { description: 'X' });
      expect(forward[key]).toEqual(current[key]);
      expect(forward[key]).toBeDefined();
    });

    test('alpha_user.manager keeps usageDescription and isPersonal', () => {
      const { forward } = merge('alpha_user', 'manager', { description: 'X' });
      expect(forward.usageDescription).toBe('');
      expect(forward.isPersonal).toBe(false);
    });

    describe.each([
      ['a to-one relationship', 'alpha_user', 'manager', ''],
      ['a to-many relationship', 'alpha_user', 'roles', '/items'],
    ])('%s', (_shape, typeName, name, core) => {
      // [field, value, the path that changes (the descriptor path is added by the test)]
      const rows: Array<
        [string, Partial<ManagedObjectSchemaRelationshipPropertyFields>, string]
      > = [
        ['description', { description: 'New text' }, '/description'],
        ['description cleared', { description: '' }, '/description'],
        ['searchable', { searchable: true }, '/searchable'],
        ['userEditable', { userEditable: true }, '/userEditable'],
        ['returnByDefault', { returnByDefault: true }, '/returnByDefault'],
        ['notViewable', { notViewable: true }, '/viewable'],
        ['notValidate', { notValidate: true }, `${core}/validate`],
        ['notify', { notify: true }, `${core}/resourceCollection/0/notify`],
        [
          'queryFilter',
          { queryFilter: 'name pr' },
          `${core}/resourceCollection/0/query/queryFilter`,
        ],
        [
          'queryFields',
          { queryFields: ['_id'] },
          `${core}/resourceCollection/0/query/fields`,
        ],
        [
          'sortKeys',
          { sortKeys: ['name'] },
          `${core}/resourceCollection/0/query/sortKeys`,
        ],
        [
          'label',
          { label: 'Other label' },
          `${core}/resourceCollection/0/label`,
        ],
        [
          'targetObject',
          { targetObject: 'alpha_organization' },
          `${core}/resourceCollection/0/path`,
        ],
        [
          'reversePropertyName',
          { reversePropertyName: 'other' },
          `${core}/reversePropertyName`,
        ],
      ];

      test.each(rows)('%s changes its own path', (_field, fields, path) => {
        const current = property(typeName, name);
        const { forward } = merge(typeName, name, fields);
        expect(changedPaths(current, forward)).toEqual(
          [path, descriptorPath(current)].sort()
        );
      });

      test('notifySelf changes its own path', () => {
        const current = property(typeName, name);
        const { forward } = merge(typeName, name, {
          notifySelf: !coreOf(current).notifySelf,
        });
        expect(changedPaths(current, forward)).toEqual(
          [`${core}/notifySelf`, descriptorPath(current)].sort()
        );
      });
    });

    test('a field set to the value the builder infers for an absent key writes nothing but the descriptor', () => {
      const current = property('alpha_user', 'manager');
      const { forward } = merge('alpha_user', 'manager', {
        userEditable: false,
        returnByDefault: false,
        notify: false,
        notValidate: false,
      });
      expect(changedPaths(current, forward)).toEqual([descriptorPath(current)]);
    });

    test('a new title changes the two titles the builder derives from it, as before', () => {
      const single = property('alpha_user', 'manager');
      expect(
        changedPaths(
          single,
          merge('alpha_user', 'manager', { title: 'Boss' }).forward
        )
      ).toEqual(
        [
          '/title',
          '/properties/_refProperties/title',
          descriptorPath(single),
        ].sort()
      );
      const many = property('alpha_user', 'roles');
      expect(
        changedPaths(
          many,
          merge('alpha_user', 'roles', { title: 'Grants' }).forward
        )
      ).toEqual(
        [
          '/title',
          '/items/title',
          '/items/properties/_refProperties/title',
          descriptorPath(many),
        ].sort()
      );
    });

    test('does not change the property it is given', () => {
      const current = property('alpha_user', 'roles');
      const reverse = reverseOf(current);
      const copy = structuredClone(current);
      const reverseCopy = structuredClone(reverse);
      mergeManagedObjectSchemaRelationshipPropertyFields(
        'roles',
        current,
        { description: 'X', many: false },
        reverse,
        true
      );
      expect(current).toEqual(copy);
      expect(reverse).toEqual(reverseCopy);
    });

    test('the result shares no object with the property it is given', () => {
      const current = property('alpha_user', 'roles');
      const reverse = reverseOf(current);
      const { forward, reverse: merged } =
        mergeManagedObjectSchemaRelationshipPropertyFields(
          'roles',
          current,
          { description: 'X' },
          reverse,
          true
        );
      expect(sharedObjects(current, forward)).toEqual([]);
      expect(sharedObjects(reverse, merged)).toEqual([]);
    });

    test('re-supplies the descriptor whether or not anything changes, and keeps one that is there', () => {
      const current = property('alpha_user', 'manager');
      const { forward } = merge('alpha_user', 'manager', {});
      expect(changedPaths(current, forward)).toEqual([descriptorPath(current)]);
      const descriptor = forward.resourceCollection[0].reverseProperty;
      expect(descriptor).toMatchObject({ type: 'array', validate: true });
      const withDescriptor = structuredClone(forward);
      withDescriptor.resourceCollection[0].reverseProperty.note = 'kept';
      const again = mergeManagedObjectSchemaRelationshipPropertyFields(
        'manager',
        withDescriptor,
        { description: 'X' },
        reverseOf(current)
      ).forward;
      expect(again.resourceCollection[0].reverseProperty.note).toBe('kept');
    });

    test('refuses a reverse side that is named but not given, and withReverse without one', () => {
      const current = property('alpha_user', 'manager');
      expect(() =>
        mergeManagedObjectSchemaRelationshipPropertyFields('manager', current, {
          description: 'X',
        })
      ).toThrow(/reverse relationship "reports"/);
      expect(() =>
        mergeManagedObjectSchemaRelationshipPropertyFields(
          'authzRoles',
          property('alpha_user', 'authzRoles'),
          { description: 'X' },
          undefined,
          true
        )
      ).toThrow(/no reverse relationship configured/);
    });
  });

  describe('many and single', () => {
    test('a to-many property becomes to-one and keeps the core, the grant type and the constraints flag', () => {
      const current = property('alpha_user', 'roles');
      const { forward } = merge('alpha_user', 'roles', { many: false });
      expect(forward.type).toBe('relationship');
      expect(forward).not.toHaveProperty('items');
      expect(forward.properties._refProperties.properties._grantType).toEqual(
        current.items.properties._refProperties.properties._grantType
      );
      expect(forward.relationshipGrantTemporalConstraintsEnforced).toBe(true);
      expect(forward.resourceCollection[0].conditionalAssociationField).toBe(
        'condition'
      );
      expect(forward.reversePropertyName).toBe('members');
      expect(forward.description).toBe(current.description);
      expect(forward.id).toBe(current.id);
    });

    test('a to-one property does not take the id or the title of the items of the to-many property it was', () => {
      const current = property('alpha_user', 'roles');
      delete current.id;
      delete current.title;
      const { forward } = mergeManagedObjectSchemaRelationshipPropertyFields(
        'roles',
        current,
        { many: false },
        reverseOf(current)
      );
      expect(forward).not.toHaveProperty('id');
      expect(forward).not.toHaveProperty('title');
    });

    test('a key that the node and its items both hold is taken from the node when the property becomes to-one', () => {
      const current = property('alpha_user', 'roles');
      current.items.description = 'text of the items';
      current.items.policies = [{ policyId: 'items' }];
      current.policies = [{ policyId: 'node' }];
      const { forward } = mergeManagedObjectSchemaRelationshipPropertyFields(
        'roles',
        current,
        { many: false },
        reverseOf(current)
      );
      expect(forward.description).toBe(current.description);
      expect(forward.policies).toEqual([{ policyId: 'node' }]);
    });

    test('a to-one property becomes to-many and moves every key of the core under items, whatever the core holds', () => {
      const coreKeys = [
        'type',
        'reverseRelationship',
        'reversePropertyName',
        'notifySelf',
        'validate',
        'properties',
        'resourceCollection',
      ];
      const current = property('alpha_user', 'manager');
      current.notifySelf = true;
      current.validate = false;
      for (const key of coreKeys) expect(current).toHaveProperty(key);
      const { forward } = mergeManagedObjectSchemaRelationshipPropertyFields(
        'manager',
        current,
        { many: true },
        reverseOf(current)
      );
      for (const key of coreKeys) {
        expect(forward.items).toHaveProperty(key);
        if (key !== 'type') expect(forward).not.toHaveProperty(key);
      }
      expect(forward.items.notifySelf).toBe(true);
      expect(forward.items.validate).toBe(false);
      expect(forward.items.reverseRelationship).toBe(true);
      expect(forward.items.reversePropertyName).toBe('reports');
      expect(Object.keys(forward.items).sort()).toEqual(
        [...coreKeys, 'id', 'title'].sort()
      );
      expect(forward.type).toBe('array');
      // the keys of the node stay on the node
      for (const key of Object.keys(current)) {
        if (!coreKeys.includes(key)) expect(forward[key]).toEqual(current[key]);
      }
    });

    test('a to-one property that becomes to-many gets the id and the title of items that the builder writes for a to-many property', () => {
      const current = property('alpha_user', 'manager');
      const { forward } = merge('alpha_user', 'manager', { many: true });
      expect(forward.items.id).toBe('manager');
      expect(forward.items.title).toBe('Manager Items');
      // the id and the title of the node itself are the ones the server assigned
      expect(forward.id).toBe(current.id);
      expect(forward.title).toBe(current.title);
    });

    test('a new title together with the new shape gives items the title derived from the new title', () => {
      const { forward } = merge('alpha_user', 'manager', {
        many: true,
        title: 'Boss',
      });
      expect(forward.title).toBe('Boss');
      expect(forward.items.title).toBe('Boss Items');
    });

    test('a to-many property that stays to-many keeps the id and the title of its items as the server has them', () => {
      const current = property('alpha_user', 'roles');
      expect(current.items.id).toMatch(/^urn:jsonschema:/);
      for (const fields of [
        { description: 'X' },
        { many: true, description: 'X' },
        cliShaped({ many: true }),
      ]) {
        const { forward } = merge('alpha_user', 'roles', fields);
        expect(forward.items.id).toBe(current.items.id);
        expect(forward.items.title).toBe(current.items.title);
      }
    });

    test("a to-many property that goes to-one and back again has the id and the title of items that the builder writes, as the to-one body has no place for the server's", () => {
      const current = property('alpha_user', 'roles');
      const one = merge('alpha_user', 'roles', { many: false }).forward;
      expect(one).not.toHaveProperty('items');
      const back = mergeManagedObjectSchemaRelationshipPropertyFields(
        'roles',
        one,
        { many: true },
        reverseOf(current)
      ).forward;
      expect(back.items.id).toBe('roles');
      expect(back.items.title).toBe(`${current.title} Items`);
      expect(changedPaths(current, back)).toEqual(
        expect.arrayContaining(['/items/id'])
      );
      // everything else of the core came back
      expect(back.items.properties).toEqual(current.items.properties);
      expect(back.items.resourceCollection).toEqual(
        current.items.resourceCollection.map((entry: any, index: number) =>
          index === 0
            ? {
                ...entry,
                reverseProperty:
                  back.items.resourceCollection[0].reverseProperty,
              }
            : entry
        )
      );
    });

    test('a to-one property becomes to-many and moves the core under items, keeping the node keys', () => {
      const current = property('alpha_user', 'manager');
      const { forward } = merge('alpha_user', 'manager', { many: true });
      expect(forward.type).toBe('array');
      expect(forward.items.type).toBe('relationship');
      expect(forward.items.properties).toEqual(current.properties);
      expect(forward.items.resourceCollection[0].path).toBe(
        'managed/alpha_user'
      );
      expect(forward.items.reversePropertyName).toBe('reports');
      expect(forward.items.validate).toBe(true);
      expect(forward).not.toHaveProperty('resourceCollection');
      expect(forward).not.toHaveProperty('properties');
      expect(forward.usageDescription).toBe('');
      expect(forward.isPersonal).toBe(false);
      expect(forward.title).toBe('Manager');
      expect(forward.searchable).toBe(false);
    });

    test('there and back again leaves a to-one property as it was, apart from the descriptor', () => {
      const current = property('alpha_user', 'manager');
      const many = merge('alpha_user', 'manager', { many: true }).forward;
      const back = mergeManagedObjectSchemaRelationshipPropertyFields(
        'manager',
        many,
        { many: false },
        reverseOf(current)
      ).forward;
      expect(changedPaths(current, back)).toEqual([descriptorPath(current)]);
    });

    test('a change together with the new shape writes both', () => {
      const { forward } = merge('alpha_user', 'roles', {
        many: false,
        description: 'Only one',
      });
      expect(forward.type).toBe('relationship');
      expect(forward.description).toBe('Only one');
      expect(
        forward.properties._refProperties.properties._grantType
      ).toBeDefined();
    });
  });

  describe('with the reverse side', () => {
    test('both bodies keep their own keys, each descriptor is built from the other side after the change', () => {
      const roles = property('alpha_user', 'roles');
      const members = property('alpha_role', 'members');
      const { forward, reverse } =
        mergeManagedObjectSchemaRelationshipPropertyFields(
          'roles',
          roles,
          { description: 'Changed text' },
          members,
          true
        );
      expect(changedPaths(roles, forward)).toEqual([
        '/description',
        '/items/resourceCollection/0/reverseProperty',
      ]);
      expect(reverse).toBeDefined();
      expect(changedPaths(members, reverse)).toEqual([
        '/description',
        '/items/resourceCollection/0/reverseProperty',
      ]);
      expect(forward.relationshipGrantTemporalConstraintsEnforced).toBe(true);
      expect(reverse!.relationshipGrantTemporalConstraintsEnforced).toBe(true);
      expect(forward.items.resourceCollection[0].reverseProperty).toMatchObject(
        { description: 'Changed text', type: 'array' }
      );
      expect(
        reverse!.items.resourceCollection[0].reverseProperty
      ).toMatchObject({ description: 'Changed text', type: 'array' });
      expect(reverse!.items.resourceCollection[0].notify).toBe(true);
      expect(reverse!.items.resourceCollection[0].conditionalAssociation).toBe(
        true
      );
    });

    test('without withReverse the reverse side is not returned and the descriptor comes from it as it is', () => {
      const roles = property('alpha_user', 'roles');
      const members = property('alpha_role', 'members');
      const { forward, reverse } =
        mergeManagedObjectSchemaRelationshipPropertyFields(
          'roles',
          roles,
          { description: 'Changed text' },
          members
        );
      expect(reverse).toBeUndefined();
      expect(
        forward.items.resourceCollection[0].reverseProperty.description
      ).toBe(members.description);
    });
  });

  describe('updateManagedObjectSchemaRelationshipProperty writes what the merge returns', () => {
    beforeEach(() => {
      getManagedObjectSchemaPropertyApi.mockReset();
      putManagedObjectSchemaPropertyApi.mockReset();
      putManagedObjectSchemaPropertyApi.mockResolvedValue({});
      getManagedObjectSchemaPropertyApi.mockImplementation(
        async (args: any) => {
          const found = propertiesOf(args.type)?.[args.propertyName];
          if (!found) {
            const error: any = new Error('not found');
            error.response = { status: 404 };
            throw error;
          }
          return found;
        }
      );
    });

    const putBody = (call: number) =>
      (putManagedObjectSchemaPropertyApi.mock.calls[call][0] as any)
        .propertyData as Record<string, any>;

    async function update(
      typeName: string,
      name: string,
      changedFields: Partial<ManagedObjectSchemaRelationshipPropertyFields>,
      withReverse = false
    ) {
      return updateManagedObjectSchemaRelationshipProperty({
        type: typeName,
        propertyName: name,
        changedFields,
        withReverse,
        state: mockConfigState(),
      });
    }

    test('roles with a new description puts the property plus the description plus the descriptor', async () => {
      const current = property('alpha_user', 'roles');
      const { forward } = await update('alpha_user', 'roles', {
        description: 'Changed text',
      });
      expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
      expect(changedPaths(current, putBody(0))).toEqual([
        '/description',
        '/items/resourceCollection/0/reverseProperty',
      ]);
      expect(forward).toEqual(putBody(0));
    });

    test('the body of a to-one property: only the field and the descriptor change', async () => {
      const current = property('alpha_user', 'manager');
      await update('alpha_user', 'manager', { searchable: true });
      expect(changedPaths(current, putBody(0))).toEqual([
        descriptorPath(current),
        '/searchable',
      ]);
    });

    test('authzRoles keeps its internal/role target', async () => {
      await update('alpha_user', 'authzRoles', { description: 'X' });
      expect(putBody(0).items.resourceCollection[0].path).toBe('internal/role');
      expect(JSON.stringify(putBody(0))).not.toContain('managed/undefined');
    });

    test('teammember.authzRoles keeps both entries of the resource collection', async () => {
      await update('teammember', 'authzRoles', { description: 'X' });
      expect(putBody(0).items.resourceCollection).toHaveLength(2);
    });

    test('with the reverse side both bodies are put, each as the merge returns it', async () => {
      const roles = property('alpha_user', 'roles');
      const members = property('alpha_role', 'members');
      const result = await update(
        'alpha_user',
        'roles',
        { description: 'Changed text' },
        true
      );
      expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(2);
      const merged = mergeManagedObjectSchemaRelationshipPropertyFields(
        'roles',
        roles,
        { description: 'Changed text' },
        members,
        true
      );
      expect(putBody(0)).toEqual(merged.forward);
      expect(putBody(1)).toEqual(merged.reverse);
      expect(result.forward).toEqual(merged.forward);
      expect(result.reverse).toEqual({
        type: 'alpha_role',
        propertyName: 'members',
        propertyData: merged.reverse,
      });
      expect(
        (putManagedObjectSchemaPropertyApi.mock.calls[1][0] as any).type
      ).toBe('alpha_role');
    });

    test('to-many to to-one keeps the core through the write', async () => {
      await update('alpha_user', 'roles', { many: false });
      expect(
        putBody(0).properties._refProperties.properties._grantType
      ).toBeDefined();
      expect(putBody(0).type).toBe('relationship');
    });

    test('to-one to to-many moves the core under items through the write and gives items an id and a title', async () => {
      const current = property('alpha_user', 'manager');
      const { forward } = await update('alpha_user', 'manager', { many: true });
      expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
      expect(putBody(0)).toEqual(forward);
      expect(putBody(0).type).toBe('array');
      expect(putBody(0)).not.toHaveProperty('properties');
      expect(putBody(0)).not.toHaveProperty('resourceCollection');
      expect(putBody(0).items.type).toBe('relationship');
      expect(putBody(0).items.properties).toEqual(current.properties);
      expect(putBody(0).items.resourceCollection[0].path).toBe(
        'managed/alpha_user'
      );
      expect(putBody(0).items.id).toBe('manager');
      expect(putBody(0).items.title).toBe('Manager Items');
      expect(putBody(0).usageDescription).toBe(current.usageDescription);
    });

    test('changed fields shaped as the command line builds them change only the named path in the body put', async () => {
      const current = property('alpha_user', 'roles');
      await update(
        'alpha_user',
        'roles',
        cliShaped({ label: 'Another label' })
      );
      expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(1);
      expect(changedPaths(current, putBody(0))).toEqual([
        '/items/resourceCollection/0/label',
        '/items/resourceCollection/0/reverseProperty',
      ]);
      expect(putBody(0).type).toBe('array');
    });

    test('changed fields shaped as the command line builds them with the reverse side put two bodies that differ in the named field only', async () => {
      const roles = property('alpha_user', 'roles');
      const members = property('alpha_role', 'members');
      await update(
        'alpha_user',
        'roles',
        cliShaped({ description: 'Changed text' }),
        true
      );
      expect(putManagedObjectSchemaPropertyApi).toHaveBeenCalledTimes(2);
      expect(changedPaths(roles, putBody(0))).toEqual([
        '/description',
        '/items/resourceCollection/0/reverseProperty',
      ]);
      expect(changedPaths(members, putBody(1))).toEqual([
        '/description',
        '/items/resourceCollection/0/reverseProperty',
      ]);
    });
  });
});
