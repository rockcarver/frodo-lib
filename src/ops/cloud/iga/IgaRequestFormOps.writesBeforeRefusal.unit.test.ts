/**
 * Run tests
 *
 *        npm run test:only IgaRequestFormOps.writesBeforeRefusal
 *
 * `deleteRequestForm` removes the assignments of the form before it deletes the form, and the id of the form is in the path of
 * only the request that deletes it, which comes last. A refusal must not come after the writes: the function asks the request
 * path guard about the path of the delete first (`assertPathBeforeWrites`), with the URL that the api module builds for it, so
 * that a form id that the guard refuses removes no assignment. The HTTP layer is replaced by a fake that asks the guard before it
 * records a request, as the real layer does. Unit test: no network, no recordings.
 */
import { jest } from '@jest/globals';
import { assertRequestPath } from '../../../api/RequestPathRefusal';

type Call = { method: string; url: string };
const calls: Call[] = [];

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      assertRequestPath(url);
      calls.push({ method, url });
      if (method === 'GET' && url.includes('/requestFormAssignments')) {
        return {
          data: {
            result: [{ formId: 'f1', objectId: 'application/a1' }],
            resultCount: 1,
            totalCount: 1,
          },
        };
      }
      return { data: body ?? { _id: 'deleted' } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

jest.unstable_mockModule('../../../api/BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const { default: FrodoLib } = await import('../../../lib/FrodoLib');
const { getRequestFormUrl } =
  await import('../../../api/cloud/iga/IgaRequestFormApi');

const frodo = FrodoLib({
  host: 'https://openam-matrix.example.com/am',
  deploymentType: 'cloud',
  realm: 'alpha',
});

beforeEach(() => {
  calls.length = 0;
});

const writes = () => calls.filter((call) => call.method !== 'GET');

describe('deleteRequestForm removes no assignment for a form id that the guard refuses', () => {
  test.each([
    '../zz-form',
    'zz-form/..',
    '%2e%2e',
    '..;zz-form',
    'zz-form%2fx',
    // the delete writes the slash as `%2F`, and the guard is asked about that path
    'zz-form/x',
    'zz-form\\x',
    'zz-form%00',
    'zz-form#f',
  ])('%j: nothing at all is sent', async (formId) => {
    await expect(
      frodo.cloud.iga.requestForm.deleteRequestForm(formId)
    ).rejects.toMatchObject({
      message: expect.stringContaining('Error deleting request form'),
    });
    expect(calls).toEqual([]);
  });

  test('the error holds the refusal, and the refusal holds no id', async () => {
    const error: any = await frodo.cloud.iga.requestForm
      .deleteRequestForm('../zz-form')
      .catch((caught: unknown) => caught);
    expect(error.originalErrors[0].code).toBe('REQUEST_PATH_REFUSED');
    expect(error.originalErrors[0].message).not.toContain('zz-form');
  });

  test('a good id reads the assignments, removes them, then deletes the form, with the URL that the precondition asked about', async () => {
    await frodo.cloud.iga.requestForm.deleteRequestForm('f1');
    expect(calls.map((call) => call.method)).toEqual(['GET', 'POST', 'DELETE']);
    expect(calls[1].url).toContain('/requestFormAssignments?_action=unassign');
    expect(calls[2].url).toBe(
      getRequestFormUrl({ formId: 'f1', state: frodo.state })
    );
    expect(calls[2].url).toBe(
      'https://openam-matrix.example.com/iga/governance/requestForms/f1'
    );
  });

  test('an id with a `%` is removed and deleted as the id that it is', async () => {
    await frodo.cloud.iga.requestForm.deleteRequestForm('zz%41');
    expect(writes().map((call) => call.method)).toEqual(['POST', 'DELETE']);
    expect(writes()[1].url).toMatch(/\/requestForms\/zz%2541$/);
  });
});
