/**
 * Run tests
 *
 *        npm run test:only IgaImportNotFound
 *
 * The import of an IGA event, scope or certification template writes the object first and creates it when the server
 * answers that it does not exist: a 404 whose message starts with "Cannot find <object> with id". The check read the
 * message as text. A message that is missing was already skipped; a message that is there but is not text (a number, an
 * array, an object) made the check itself throw a `TypeError`, and the answer of the server was lost (frodo-lib#1266).
 *
 * Now only a message that is text can be the "not found" that creates the object. Any other answer is reported like every
 * other failure of the write: the error of the request is the cause of the error of the import.
 *
 * The api layer is replaced by a function that rejects with what the real one rejects with: the raw axios error.
 *
 * Mocked unit test: no recordings, no tenant.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';
import {
  expectWrappedFailure,
  failedRequestWithBody,
} from '../../../test/utils/ErrorWrapping';

type Mock = ReturnType<typeof jest.fn<(...args: any[]) => Promise<any>>>;
const mock = (): Mock => jest.fn<(...args: any[]) => Promise<any>>();

const putEvent = mock();
const createEvent = mock();
const putScope = mock();
const createScope = mock();
const putCertificationTemplate = mock();
const createCertificationTemplate = mock();

const actualEventApi = await import('../../../api/cloud/iga/IgaEventApi');
jest.unstable_mockModule('../../../api/cloud/iga/IgaEventApi', () => ({
  ...actualEventApi,
  putEvent,
  createEvent,
}));
const actualScopeApi = await import('../../../api/cloud/iga/IgaScopeApi');
jest.unstable_mockModule('../../../api/cloud/iga/IgaScopeApi', () => ({
  ...actualScopeApi,
  putScope,
  createScope,
}));
const actualTemplateApi =
  await import('../../../api/cloud/iga/IgaCertificationTemplateApi');
jest.unstable_mockModule(
  '../../../api/cloud/iga/IgaCertificationTemplateApi',
  () => ({
    ...actualTemplateApi,
    putCertificationTemplate,
    createCertificationTemplate,
  })
);

const { importEvents } = await import('./IgaEventOps');
const { importScopes } = await import('./IgaScopeOps');
const { importCertificationTemplates } =
  await import('./IgaCertificationTemplateOps');

const state = StateImpl({});
state.setRealm('alpha');
// skip the comparison with the remote object: it would read the tenant
state.setForceUpdate(true);

type Family = {
  name: string;
  /** the message of the error of the import when the write fails */
  message: string;
  /** the text of the "not found" answer that makes the import create the object */
  notFound: string;
  put: Mock;
  create: Mock;
  run: () => Promise<unknown[]>;
};

const FAMILIES: Family[] = [
  {
    name: 'importEvents',
    message: "Error importing event 'Sample event'",
    notFound: 'Cannot find event with id e1',
    put: putEvent,
    create: createEvent,
    run: () =>
      importEvents({
        importData: {
          event: { e1: { id: 'e1', name: 'Sample event' } },
        } as any,
        options: { deps: false },
        state,
      }),
  },
  {
    name: 'importScopes',
    message: 'Error importing scope Sample scope',
    notFound: 'Cannot find scope with id s1',
    put: putScope,
    create: createScope,
    run: () =>
      importScopes({
        importData: {
          scope: { s1: { id: 's1', name: 'Sample scope' } },
        } as any,
        state,
      }),
  },
  {
    name: 'importCertificationTemplates',
    message: "Error importing certification template 'Sample template'",
    notFound: 'Cannot find template with id t1',
    put: putCertificationTemplate,
    create: createCertificationTemplate,
    run: () =>
      importCertificationTemplates({
        importData: {
          certificationTemplate: { t1: { id: 't1', name: 'Sample template' } },
        } as any,
        options: { deps: false },
        state,
      }),
  },
];

beforeEach(() => {
  for (const family of FAMILIES) {
    family.put.mockReset();
    family.create.mockReset();
  }
});

describe.each(FAMILIES)('$name: a 404 whose message is not text', (family) => {
  test.each([
    ['a number', { message: 404 }],
    ['an array', { message: ['Cannot find with id'] }],
    ['an object', { message: { text: 'Cannot find with id' } }],
    ['true', { message: true }],
  ])(
    '1: %s: the original error is the cause, not a TypeError',
    async (_name, body) => {
      const original = failedRequestWithBody(404, body);
      family.put.mockRejectedValue(original);

      await expectWrappedFailure(family.run(), family.message, original);
      expect(family.put).toHaveBeenCalledTimes(1);
      expect(family.create).not.toHaveBeenCalled();
    }
  );

  test.each([
    ['no body', ''],
    ['a body that is null', null],
    ['an object without a message', {}],
    ['an empty message', { message: '' }],
  ])(
    '2: %s: the original error is the cause and nothing is created',
    async (_name, body) => {
      const original = failedRequestWithBody(404, body);
      family.put.mockRejectedValue(original);

      await expectWrappedFailure(family.run(), family.message, original);
      expect(family.create).not.toHaveBeenCalled();
    }
  );
});

describe.each(FAMILIES)('$name: answers that carry text', (family) => {
  test('3: a 404 that says the object cannot be found creates it', async () => {
    const created = { id: 'created' };
    family.put.mockRejectedValue(
      failedRequestWithBody(404, { message: family.notFound })
    );
    family.create.mockResolvedValue(created);

    const result = await family.run();

    expect(result).toEqual([created]);
    expect(family.create).toHaveBeenCalledTimes(1);
  });

  test('4: a 404 with another text is the cause and nothing is created', async () => {
    const original = failedRequestWithBody(404, { message: 'Not Found' });
    family.put.mockRejectedValue(original);

    await expectWrappedFailure(family.run(), family.message, original);
    expect(family.create).not.toHaveBeenCalled();
  });

  test('5: a 500 with the text of a "not found" is the cause and nothing is created', async () => {
    const original = failedRequestWithBody(500, { message: family.notFound });
    family.put.mockRejectedValue(original);

    await expectWrappedFailure(family.run(), family.message, original);
    expect(family.create).not.toHaveBeenCalled();
  });

  test('6: a write that succeeds is returned and nothing is created', async () => {
    const written = { id: 'written' };
    family.put.mockResolvedValue(written);

    const result = await family.run();

    expect(result).toEqual([written]);
    expect(family.create).not.toHaveBeenCalled();
  });
});
