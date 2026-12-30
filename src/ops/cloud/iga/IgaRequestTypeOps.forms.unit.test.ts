/**
 * Run tests
 *
 *        npm run test:only IgaRequestTypeOps.forms
 *
 * Request types and the request forms that belong to them: which forms an export holds and an import writes, in which order, and
 * when a request type needs a write with force update off. The tenant is one in memory: no network, no recordings.
 */
import { jest } from '@jest/globals';
import { createFakeGovernance } from '../../../test/utils/FakeGovernance';

const tenant = createFakeGovernance();

jest.unstable_mockModule('../../../api/BaseApi', () => ({
  generateAmApi: tenant.api,
  generateAmAuthApi: tenant.api,
  generateOauth2Api: tenant.api,
  generateIdmApi: tenant.api,
  generateIdmSystemApi: tenant.api,
  generateLogKeysApi: tenant.api,
  generateLogApi: tenant.api,
  generateEnvApi: tenant.api,
  generateGovernanceApi: tenant.api,
  generateWSFedApi: tenant.api,
  generateReleaseApi: tenant.api,
}));

const { default: FrodoLib } = await import('../../../lib/FrodoLib');

const frodo = FrodoLib({
  host: 'https://openam-matrix.example.com/am',
  deploymentType: 'cloud',
  realm: 'alpha',
});
const { requestType } = frodo.cloud.iga;

beforeEach(() => {
  tenant.reset();
  frodo.state.setForceUpdate(true);
});

const typeOf = (id: string, extra: Record<string, unknown> = {}): any => ({
  id,
  displayName: `name of ${id}`,
  custom: true,
  workflow: {},
  ...extra,
});

const formOf = (
  id: string,
  objectIds: string[],
  categories: Record<string, unknown> = {}
): any => ({
  id,
  name: `name of ${id}`,
  type: 'request',
  categories: { operation: 'create', ...categories },
  form: {},
  assignments: objectIds.map((objectId) => ({ formId: id, objectId })),
});

/** the data of an import, a new copy for each call, as a caller reads it from a file */
const fileOf = (types: any[], forms: any[] = []): any =>
  JSON.parse(
    JSON.stringify({
      requestType: Object.fromEntries(types.map((type) => [type.id, type])),
      requestForm: Object.fromEntries(forms.map((form) => [form.id, form])),
    })
  );

const writtenForms = () =>
  [...tenant.forms.values()].map((form) => form.name).sort();

describe('importRequestTypes() with the request forms of the file', () => {
  const file = () =>
    fileOf(
      [typeOf('t1'), typeOf('t2')],
      [
        formOf('f1', ['requestType/t1']),
        formOf('f2', ['requestType/t2']),
        formOf('f3', [], { requestType: 't1' }),
        formOf('f4', ['application/a1/User/create']),
      ]
    );

  test('writes the types first, then the forms and their assignments', async () => {
    const response = await requestType.importRequestTypes(
      fileOf([typeOf('t1')], [formOf('f1', ['requestType/t1'])])
    );
    expect(response.map((type) => type.id)).toEqual(['t1']);
    expect(tenant.writes()).toEqual([
      'POST requestTypes',
      'PUT requestForms/f1',
      'POST requestFormAssignments?action',
    ]);
  });

  test('writes only the forms that belong to the imported type', async () => {
    await requestType.importRequestTypes(file(), 't1');
    expect(writtenForms()).toEqual(['name of f1', 'name of f3']);
    expect([...tenant.types.keys()]).toEqual(['t1']);
  });

  test('options without deps write no forms', async () => {
    await requestType.importRequestTypes(file(), undefined, undefined, {
      onlyCustom: false,
    });
    expect(writtenForms()).toEqual([]);
  });

  test('a failed assignment is handed to the callback and does not reject the call', async () => {
    tenant.failures.add('POST requestFormAssignments');
    const errors: string[] = [];
    const results: string[] = [];
    const response = await requestType.importRequestTypes(
      fileOf([typeOf('t1')], [formOf('f1', ['requestType/t1'])]),
      undefined,
      undefined,
      undefined,
      (error, result) => {
        if (error) errors.push(error.message);
        else results.push(result.id);
      }
    );
    expect(response.map((type) => type.id)).toEqual(['t1']);
    expect(errors).toEqual([
      'Error importing assignments for request form name of f1',
    ]);
    // the callback of the request types is told of no form
    expect(results).toEqual(['t1']);
  });

  const shared = () =>
    fileOf(
      [typeOf('t1'), typeOf('t2')],
      [formOf('f1', ['requestType/t1', 'requestType/t2', 'lcm/user/create'])]
    );

  test.each([
    ['id', 't1', undefined],
    ['name', undefined, 'name of t1'],
  ])(
    'an import of one type by %s takes no assignment away from the other objects',
    async (_by, typeId, typeName) => {
      tenant.addType(typeOf('t2'));
      tenant.addForm(formOf('of-t2', []), 'requestType/t2');
      tenant.addForm(formOf('of-lcm', []), 'lcm/user/create');
      await requestType.importRequestTypes(shared(), typeId, typeName);
      expect(tenant.assignmentsOf('new-form-1')).toEqual(['requestType/t1']);
      expect(tenant.assignmentsOf('of-t2')).toEqual(['requestType/t2']);
      expect(tenant.assignmentsOf('of-lcm')).toEqual(['lcm/user/create']);
    }
  );

  test('an import of the whole file writes every assignment of the forms', async () => {
    await requestType.importRequestTypes(shared());
    expect([...tenant.forms.keys()]).toEqual(['new-form-1']);
    expect(
      tenant.writes().filter((write) => write.includes('Assignments'))
    ).toHaveLength(3);
  });

  test('a type without an id does not stand for the forms that name no type', async () => {
    const data = fileOf([typeOf('x')], [formOf('f1', [])]);
    delete data.requestType.x.id;
    await requestType.importRequestTypes(data);
    expect(writtenForms()).toEqual([]);
  });

  test.each([
    ['id', 'built-in', undefined],
    ['name', undefined, 'name of built-in'],
  ])(
    'onlyCustom keeps a built-in type that is named by %s from being written',
    async (_by, typeId, typeName) => {
      tenant.addType(
        typeOf('built-in', { custom: false, workflow: { id: 'old' } })
      );
      expect(
        await requestType.importRequestTypes(
          fileOf([
            typeOf('built-in', { custom: false, workflow: { id: 'new' } }),
          ]),
          typeId,
          typeName,
          { onlyCustom: true }
        )
      ).toEqual([]);
      expect(tenant.writes()).toEqual([]);
    }
  );

  test('the forms of a type that failed are not written', async () => {
    tenant.failures.add('PATCH requestTypes/t2');
    const errors: string[] = [];
    await requestType.importRequestTypes(
      fileOf(
        [typeOf('t1'), typeOf('t2', { custom: false })],
        [formOf('f1', ['requestType/t1']), formOf('f2', ['requestType/t2'])]
      ),
      undefined,
      undefined,
      undefined,
      (error) => {
        if (error) errors.push(error.message);
      }
    );
    expect(errors).toEqual(['Error importing request type name of t2']);
    expect(writtenForms()).toEqual(['name of f1']);
  });

  test('a type that cannot be prepared is reported and the others are imported', async () => {
    const data = fileOf([typeOf('bad'), typeOf('t1')]);
    data.requestType.bad.validation = Object.freeze({ source: ['a', 'b'] });
    const errors: string[] = [];
    const response = await requestType.importRequestTypes(
      data,
      undefined,
      undefined,
      undefined,
      (error) => {
        if (error) errors.push(error.message);
      }
    );
    expect(errors).toEqual(['Error importing request type name of bad']);
    expect(response.map((type) => type.id)).toEqual(['t1']);
  });
});

describe('the workflow of a request type with force update off', () => {
  const linked = (id: string, custom: boolean, workflow?: string) =>
    typeOf(id, { custom, workflow: workflow ? { id: workflow } : {} });

  test.each([
    ['custom', true, 'POST requestTypes'],
    ['built-in', false, 'PATCH requestTypes/t1'],
  ])(
    'another workflow is written to a %s type',
    async (_kind, custom, write) => {
      tenant.addType(linked('t1', custom, 'old'));
      frodo.state.setForceUpdate(false);
      const response = await requestType.importRequestTypes(
        fileOf([linked('t1', custom, 'new')])
      );
      expect(tenant.writes()).toEqual([write]);
      expect(response.map((type) => type.workflow.id)).toEqual(['new']);
    }
  );

  test.each([
    ['custom', true],
    ['built-in', false],
  ])('the same workflow is not written to a %s type', async (_kind, custom) => {
    tenant.addType(linked('t1', custom, 'same'));
    frodo.state.setForceUpdate(false);
    expect(
      await requestType.importRequestTypes(
        fileOf([linked('t1', custom, 'same')])
      )
    ).toEqual([]);
    expect(tenant.writes()).toEqual([]);
  });

  test('a custom type without a workflow is written over one that has a workflow', async () => {
    tenant.addType(linked('t1', true, 'old'));
    frodo.state.setForceUpdate(false);
    await requestType.importRequestTypes(fileOf([linked('t1', true)]));
    expect(tenant.writes()).toEqual(['POST requestTypes']);
  });

  test('a built-in type without a workflow in the file keeps the one of the tenant', async () => {
    tenant.addType(linked('t1', false, 'old'));
    frodo.state.setForceUpdate(false);
    await requestType.importRequestTypes(fileOf([linked('t1', false)]));
    expect(tenant.writes()).toEqual([]);
  });

  test('updateRequestType writes another workflow', async () => {
    tenant.addType(linked('t1', true, 'old'));
    frodo.state.setForceUpdate(false);
    const written = await requestType.updateRequestType(
      't1',
      linked('t1', true, 'new')
    );
    expect(written.workflow.id).toBe('new');
    expect(tenant.writes()).toEqual(['PUT requestTypes/t1']);
  });
});

describe('the request forms in the export of a request type', () => {
  test('a form that is assigned and named in the categories is read and held once', async () => {
    tenant.addType(typeOf('t1'));
    tenant.addForm(formOf('f1', [], { requestType: 't1' }), 'requestType/t1');
    const exported = await requestType.exportRequestType('t1');
    expect(Object.keys(exported.requestForm)).toEqual(['f1']);
    expect(
      tenant.calls.filter((call) => call.path === 'requestForms/f1')
    ).toHaveLength(1);
  });

  test('a form that only names the type in its categories is held', async () => {
    tenant.addType(typeOf('t1'));
    tenant.addForm(formOf('f1', [], { requestType: 't1' }));
    const exported = await requestType.exportRequestType('t1');
    expect(Object.keys(exported.requestForm)).toEqual(['f1']);
  });

  test('a form of a type whose id only starts with this id is not held', async () => {
    tenant.addType(typeOf('t1'));
    tenant.addType(typeOf('t1-more'));
    tenant.addForm(formOf('f1', []), 'requestType/t1');
    tenant.addForm(formOf('f2', []), 'requestType/t1-more');
    const exported = await requestType.exportRequestType('t1');
    expect(Object.keys(exported.requestForm)).toEqual(['f1']);
    expect(Object.keys(exported.requestType)).toEqual(['t1']);
  });

  test('a type that cannot be exported goes to the callback and the others are exported', async () => {
    tenant.addType(typeOf('stale'));
    tenant.addType(typeOf('t1'));
    tenant.addAssignment('gone', 'requestType/stale');
    const errors: string[] = [];
    const exported = await requestType.exportRequestTypes(
      undefined,
      (error) => {
        if (error) errors.push(error.message);
      }
    );
    expect(Object.keys(exported.requestType)).toEqual(['t1']);
    expect(errors).toEqual(['Error exporting request type name of stale']);
    await expect(requestType.exportRequestTypes()).rejects.toMatchObject({
      message: expect.stringContaining('Error exporting request types'),
    });
  });
});
