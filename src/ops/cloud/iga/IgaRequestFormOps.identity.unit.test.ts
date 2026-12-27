/**
 * Run tests
 *
 *        npm run test:only IgaRequestFormOps.identity
 *
 * The tenant gives a new request form an id of its own, so the id of a file does not stand for the same form in another tenant,
 * nor in the same tenant once an import has created it. These tests say which form the import of a file writes to, and that the
 * assignments of a form are imported also when the form itself needs no write. The tenant is one in memory: no network, no
 * recordings.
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
const { requestForm } = frodo.cloud.iga;

let verbose: string[];
beforeEach(() => {
  tenant.reset();
  tenant.addType({ id: 't1', displayName: 'Type 1', custom: true });
  tenant.addType({ id: 't2', displayName: 'Type 2', custom: true });
  verbose = [];
  frodo.state.setVerboseHandler((message) => verbose.push(String(message)));
  frodo.state.setForceUpdate(true);
});

const formOf = (id: string, extra: Record<string, unknown> = {}): any => ({
  id,
  name: 'zion form',
  type: 'request',
  description: 'a form',
  categories: {
    applicationType: null,
    objectType: null,
    operation: 'create',
  },
  form: {},
  ...extra,
});

const assignedTo = (id: string, ...objectIds: string[]) => ({
  assignments: objectIds.map((objectId) => ({ formId: id, objectId })),
});

/** the data of an import, a new copy for each call, as a caller reads it from a file */
const fileOf = (...forms: any[]) => ({
  requestForm: Object.fromEntries(
    forms.map((form) => [form.id, JSON.parse(JSON.stringify(form))])
  ),
});

const importForms = (data: any, callback?: any) =>
  requestForm.importRequestForms(
    data,
    undefined,
    undefined,
    { deps: false },
    callback
  );

const fileForm = formOf('file-id', assignedTo('file-id', 'requestType/t1'));

describe('which request form the import of a file writes to', () => {
  test('no form of that id or name: one is created with an id of the tenant, and it is said', async () => {
    const response = await importForms(fileOf(fileForm));
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
    expect(tenant.assignmentsOf('new-form-1')).toEqual(['requestType/t1']);
    expect(verbose).toContain(
      "Request form 'zion form' was created with the id 'new-form-1'; the file has the id 'file-id'."
    );
  });

  test('the same file again writes to the form that the first import created', async () => {
    await importForms(fileOf(fileForm));
    const response = await importForms(fileOf(fileForm));
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
    expect([...tenant.forms.keys()]).toEqual(['new-form-1']);
    expect(verbose).toContain(
      "Request form 'zion form' of the file (id 'file-id') was written to the request form 'new-form-1' of the same name."
    );
  });

  test('with force update off the same file again writes nothing and returns nothing', async () => {
    await importForms(fileOf(fileForm));
    frodo.state.setForceUpdate(false);
    tenant.calls.length = 0;
    expect(await importForms(fileOf(fileForm))).toEqual([]);
    expect(tenant.writes()).toEqual([]);
  });

  test('a change is written to the form of the same name, with its id and without the revision of the file', async () => {
    await importForms(fileOf(fileForm));
    frodo.state.setForceUpdate(false);
    tenant.calls.length = 0;
    const response = await importForms(
      fileOf({ ...fileForm, _rev: 7, description: 'changed' })
    );
    expect(response.map((form) => form.description)).toEqual(['changed']);
    expect(tenant.writes()).toEqual(['PUT requestForms/new-form-1']);
    const put = tenant.calls.find((call) => call.method === 'PUT');
    expect(put.body.id).toBe('new-form-1');
    expect(put.body).not.toHaveProperty('_rev');
  });

  test('several forms of the name assigned to the same objects: nothing is written, the other forms are imported', async () => {
    tenant.addForm(formOf('a'), 'requestType/t1');
    tenant.addForm(formOf('b'), 'requestType/t2');
    const both = formOf(
      'file-id',
      assignedTo('file-id', 'requestType/t1', 'requestType/t2')
    );
    const other = formOf('other-id', { name: 'matrix form' });
    const errors: any[] = [];
    const response = await importForms(fileOf(both, other), (error) => {
      if (error) errors.push(error);
    });
    expect(response.map((form) => form.name)).toEqual(['matrix form']);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toBe('Error importing request form zion form');
    expect(errors[0].originalErrors[0].message).toContain(
      "No request form has the id 'file-id', and 2 request forms named 'zion form' match it (a, b)."
    );
    expect(tenant.assignmentsOf('a')).toEqual(['requestType/t1']);
    expect(tenant.assignmentsOf('b')).toEqual(['requestType/t2']);

    await expect(importForms(fileOf(both))).rejects.toMatchObject({
      message: expect.stringContaining(
        'Error importing request form zion form'
      ),
    });
  });

  test('a form of the same name that is assigned to something else is left alone', async () => {
    tenant.addForm(formOf('elsewhere'), 'requestType/t2');
    const response = await importForms(fileOf(fileForm));
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
    expect(tenant.assignmentsOf('elsewhere')).toEqual(['requestType/t2']);
  });

  test('a form that is assigned to nothing is not created twice', async () => {
    const free = formOf('file-id');
    await importForms(fileOf(free));
    await importForms(fileOf(free));
    expect([...tenant.forms.keys()]).toEqual(['new-form-1']);
  });

  test('a form that is assigned to nothing does not take one that is assigned', async () => {
    tenant.addForm(formOf('assigned'), 'requestType/t1');
    const response = await importForms(fileOf(formOf('file-id')));
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
  });

  const categorised = formOf('file-id', {
    categories: { operation: 'create', requestType: 't1' },
  });

  test('a form that names its request type only in its categories is not created twice', async () => {
    await importForms(fileOf(categorised));
    const response = await importForms(fileOf(categorised));
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
    expect([...tenant.forms.keys()]).toEqual(['new-form-1']);
  });

  test('a form that names the type in its categories is found also when it is assigned to another object', async () => {
    tenant.addForm(
      formOf('named', { categories: categorised.categories }),
      'requestType/t2'
    );
    const response = await importForms(fileOf(categorised));
    expect(response.map((form) => form.id)).toEqual(['named']);
    expect([...tenant.forms.keys()]).toEqual(['named']);
    expect(tenant.assignmentsOf('named')).toEqual(['requestType/t2']);
  });

  test('the form that is assigned comes before one that only names the type in its categories', async () => {
    tenant.addForm(formOf('named', { categories: categorised.categories }));
    tenant.addForm(formOf('assigned'), 'requestType/t1');
    const response = await importForms(fileOf(fileForm));
    expect(response.map((form) => form.id)).toEqual(['assigned']);
  });

  test('a retry after a failed assignment writes to the form of the first import', async () => {
    tenant.failures.add('POST requestFormAssignments');
    await importForms(fileOf(fileForm), () => undefined);
    tenant.failures.clear();
    const response = await importForms(fileOf(fileForm));
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
    expect([...tenant.forms.keys()]).toEqual(['new-form-1']);
    expect(tenant.assignmentsOf('new-form-1')).toEqual(['requestType/t1']);
  });

  test.each([
    ['another form type', { type: 'lcmRequest' }],
    ['other categories', { categories: { operation: 'update' } }],
  ])(
    'a form of the name that is assigned to nothing and of %s is left alone',
    async (_what, difference) => {
      tenant.addForm(formOf('draft', difference));
      for (const form of [fileForm, formOf('other-file-id')]) {
        await importForms(fileOf(form));
      }
      expect(tenant.forms.get('draft')).not.toHaveProperty('assignments');
      expect(tenant.calls).not.toContainEqual(
        expect.objectContaining({
          method: 'PUT',
          path: 'requestForms/draft',
        })
      );
    }
  );

  test('the request type of the categories finds the form that is assigned to it', async () => {
    tenant.addForm(formOf('a'), 'requestType/t1');
    const byCategory = formOf('file-id', {
      categories: { operation: 'create', requestType: 't1' },
    });
    const response = await importForms(fileOf(byCategory));
    expect(response.map((form) => form.id)).toEqual(['a']);
    expect([...tenant.forms.keys()]).toEqual(['a']);
  });

  test('a form that has the id of the file is written without a search by name', async () => {
    tenant.addForm(formOf('file-id'));
    await importForms(fileOf(fileForm));
    expect(tenant.calls.map((call) => call.path)).not.toContain('requestForms');
    expect(tenant.assignmentsOf('file-id')).toEqual(['requestType/t1']);
  });

  test('a read of the form that fails with another error than 404 writes nothing', async () => {
    tenant.failures.add('GET requestForms/file-id');
    const errors: any[] = [];
    expect(
      await importForms(fileOf(fileForm), (error) => errors.push(error))
    ).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(tenant.writes()).toEqual([]);
  });
});

describe('the assignments of an imported request form', () => {
  test('a form that needs no write still gets its missing assignments', async () => {
    tenant.addForm(formOf('file-id'));
    frodo.state.setForceUpdate(false);
    const results: any[] = [];
    const response = await importForms(fileOf(fileForm), (error, result) =>
      results.push(error ?? result.id)
    );
    expect(tenant.writes()).toEqual(['POST requestFormAssignments?action']);
    expect(response.map((form) => form.id)).toEqual(['file-id']);
    expect(response[0].assignments).toEqual([
      { formId: 'file-id', objectId: 'requestType/t1' },
    ]);
    expect(results).toEqual(['file-id']);
  });

  test('a form and assignments that the tenant holds write and return nothing', async () => {
    tenant.addForm(formOf('file-id'), 'requestType/t1');
    frodo.state.setForceUpdate(false);
    expect(await importForms(fileOf(fileForm))).toEqual([]);
    expect(tenant.writes()).toEqual([]);
  });

  test('a failed assignment is handed to the callback, and the written form is returned', async () => {
    tenant.failures.add('POST requestFormAssignments');
    const errors: any[] = [];
    const response = await importForms(fileOf(fileForm), (error) => {
      if (error) errors.push(error.message);
    });
    expect(errors).toEqual([
      'Error importing assignments for request form zion form',
    ]);
    expect(response.map((form) => form.id)).toEqual(['new-form-1']);
  });
});

describe('the export of a request form', () => {
  test('a form without categories is exported with the request types of its assignments', async () => {
    tenant.addForm(
      { id: 'bare', name: 'bare', type: 'request', form: {} },
      'requestType/t1'
    );
    const exported = await requestForm.exportRequestForm('bare');
    expect(Object.keys(exported.requestForm)).toEqual(['bare']);
    expect(Object.keys(exported.requestType)).toEqual(['t1']);
  });
});
