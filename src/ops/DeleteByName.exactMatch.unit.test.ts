/**
 * Run tests
 *
 *        npm run test:only -- src/ops/DeleteByName.exactMatch
 *
 * The functions that delete one object by the name (or entity id) that the caller typed look the object up with a filter that holds
 * the typed text: `deleteScriptByName`, `deleteResourceTypeByName`, `deleteInternalRoleByName`, `deleteSaml2Provider`,
 * `deleteEventByName`, `deleteRequestFormByName` and `deleteRequestTypeByName`. Whatever the server does with that text (a quote, an
 * operator or a pattern can make a filter match another object, and a server can match more than the text), only an object whose name
 * is the typed name is deleted. The fake tenant here is the worst case: it answers a lookup with all the objects that it holds, and the
 * answer does not depend on the typed text, so what these tests prove is what the ops layer does with an answer that holds too much.
 * The same functions are also exercised for a deletion of the object that is found, by the id that the tenant listed for it.
 * Nothing here needs a tenant or a recording: the HTTP layer (`BaseApi`) is replaced by a fake that records every request, and the
 * real api and ops layers run through the `frodo` facade.
 *
 * `deleteConfigEntitiesByType` and `deleteOrphanedRequestFormAssignments` select what they delete by a prefix: see the last two
 * describe blocks.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

type Call = { method: string; url: string; body?: unknown };
type Answer = { data: unknown } | undefined;

const calls: Call[] = [];
/** what the fake answers; a request that nothing answers gets the default answer of its method */
let script: ((call: Call) => Answer) | undefined;

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      calls.push({ method, url, body });
      const scripted = script?.({ method, url, body });
      if (scripted) return scripted;
      if (method === 'DELETE') return { data: { _id: 'deleted' } };
      return { data: { result: [], resultCount: 0, totalCount: 0 } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

jest.unstable_mockModule('../api/BaseApi', () => ({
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

const { default: FrodoLib } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');
const { readInternalRoleByName } = await import('./InternalRoleOps');

type Frodo = ReturnType<typeof FrodoLib>;
type Failure = InstanceType<typeof FrodoError>;

const HOST = 'https://openam-matrix.example.com/am';
const AM = `${HOST}/json/realms/root/realms/alpha`;
const IDM = 'https://openam-matrix.example.com/openidm';
const GOV = 'https://openam-matrix.example.com/iga/governance';
const frodo: Frodo = FrodoLib({
  host: HOST,
  deploymentType: 'cloud',
  realm: 'alpha',
});

/** a name that holds filter text; it is only ever data of these tests */
const FILTER_NAME = "a' or name pr or '";
const NAME = 'the-one';

/** the messages of the error that a call throws and of every error nested in it */
function messages(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const nested = ((error as Failure).originalErrors ?? []).flatMap(messages);
  return [error.message, ...nested];
}

async function failureOf(call: Promise<unknown>): Promise<Failure> {
  try {
    await call;
  } catch (error) {
    return error as Failure;
  }
  throw new Error('the call was expected to fail');
}

const deletes = () => calls.filter((c) => c.method === 'DELETE');
const gets = () => calls.filter((c) => c.method === 'GET');

/** the paged answer of the managed objects and internal objects */
const page = (list: unknown[]) => ({
  result: list,
  resultCount: list.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});
/** the answer of a list on a governance endpoint: the page that holds everything */
const iga = (list: unknown[]) => ({
  result: list,
  resultCount: list.length,
  totalCount: list.length,
});

type Family = {
  /** the function under test */
  fn: string;
  /** the request that is the lookup: the fake answers it with `answer(objects)` */
  lookup: RegExp;
  /** an object of the family with this id and this name, as the lookup answers it */
  object: (id: string, name: string) => unknown;
  /** the body of the answer to the lookup, for the objects that the tenant holds */
  answer: (objects: unknown[]) => unknown;
  /** the id of an object, as it appears in the path of the delete */
  deleteUrl: (id: string) => string;
  /** what the call does for a typed name */
  run: (name: string) => Promise<unknown>;
  /** the message of the error of a name that no object has */
  notFound: (name: string) => string;
  /** the message of the error of a name that more than one object has */
  several: (name: string) => string;
  /** the message of the error that wraps the failure; absent when the function throws the not-found and the several-found errors as they are */
  wrapper?: (name: string) => string;
};

const FAMILIES: Family[] = [
  {
    fn: 'deleteScriptByName',
    lookup: new RegExp(`^${AM}/scripts\\?_queryFilter=name`),
    object: (_id, name) => ({ _id, name }),
    answer: (result) => ({ result, resultCount: result.length }),
    deleteUrl: (id) => `${AM}/scripts/${id}`,
    run: (name) => frodo.script.deleteScriptByName(name),
    notFound: (name) => `Script with name ${name} does not exist.`,
    several: () => 'More than one script has this name: none was deleted',
    wrapper: (name) => `Error deleting alpha realm script ${name}`,
  },
  {
    fn: 'deleteResourceTypeByName',
    lookup: new RegExp(`^${AM}/resourcetypes\\?`),
    object: (uuid, name) => ({ uuid, name }),
    answer: (result) => ({ result, resultCount: result.length }),
    deleteUrl: (id) => `${AM}/resourcetypes/${id}`,
    run: (name) => frodo.authz.resourceType.deleteResourceTypeByName(name),
    notFound: (name) =>
      `Resource Type with name ${name} does not exist in realm alpha`,
    several: (name) => `2 alpha realm resource types '${name}' found`,
    wrapper: (name) => `Error deleting alpha realm resource type ${name}`,
  },
  {
    fn: 'deleteInternalRoleByName',
    lookup: new RegExp(`^${IDM}/internal/role\\?_queryFilter=`),
    object: (_id, name) => ({ _id, name }),
    answer: page,
    deleteUrl: (id) => `${IDM}/internal/role/${id}`,
    run: (name) => frodo.role.deleteInternalRoleByName(name),
    notFound: (name) => `InternalRole '${name}' not found`,
    several: (name) => `2 internal roles '${name}' found`,
    // the not-found and the several-found errors are thrown as they are (the wrapper is for a failed request)
  },
  {
    fn: 'deleteApplicationByName',
    lookup: new RegExp(`^${IDM}/managed/alpha_application\\?_queryFilter=`),
    object: (_id, name) => ({ _id, name }),
    answer: page,
    deleteUrl: (id) => `${IDM}/managed/alpha_application/${id}`,
    run: (name) => frodo.app.deleteApplicationByName(name, false),
    notFound: (name) => `Application '${name}' not found`,
    several: () => 'More than one application has this name: none was deleted',
    // the not-found and the several-found errors are thrown as they are (the wrapper is for a failed request)
  },
  {
    fn: 'deleteApplicationOwnedObjectsByName',
    lookup: new RegExp(`^${IDM}/managed/alpha_application\\?_queryFilter=`),
    // the connector of an application is the object that this function deletes, and it is named by the record
    object: (id, name) => ({ _id: id, name, connectorId: `ldap-${id}` }),
    answer: page,
    deleteUrl: (id) => `${IDM}/config/provisioner.openicf/ldap-${id}`,
    run: (name) => frodo.app.deleteApplicationOwnedObjectsByName(name),
    notFound: (name) => `alpha realm application '${name}' not found`,
    several: () => 'More than one application has this name: none was deleted',
    wrapper: (name) => `Error reading alpha realm application ${name}`,
  },
  {
    fn: 'deleteSaml2Provider',
    lookup: new RegExp(`^${AM}/realm-config/saml2\\?_queryFilter=entityId`),
    object: (_id, entityId) => ({ _id, entityId, location: 'hosted' }),
    answer: (result) => ({ result, resultCount: result.length }),
    deleteUrl: (id) => `${AM}/realm-config/saml2/hosted/${id}`,
    run: (name) => frodo.saml2.entityProvider.deleteSaml2Provider(name),
    notFound: (name) =>
      `No alpha realm provider with entity id '${name}' found`,
    several: (name) =>
      `Multiple alpha realm providers with entity id '${name}' found`,
    wrapper: (name) => `Error deleting alpha realm saml2 provider ${name}`,
  },
  {
    fn: 'deleteEventByName',
    lookup: new RegExp(`^${GOV}/event\\?`),
    object: (id, name) => ({ id, name }),
    answer: iga,
    deleteUrl: (id) => `${GOV}/event/${id}`,
    run: (name) => frodo.cloud.iga.event.deleteEventByName(name),
    notFound: (name) =>
      `Expected to find a single event named '${name}', but 0 were found.`,
    several: (name) =>
      `Expected to find a single event named '${name}', but 2 were found.`,
    wrapper: (name) => `Error deleting event ${name}`,
  },
  {
    fn: 'deleteRequestFormByName',
    lookup: new RegExp(`^${GOV}/requestForms\\?`),
    object: (id, name) => ({ id, name }),
    answer: iga,
    deleteUrl: (id) => `${GOV}/requestForms/${id}`,
    run: (name) => frodo.cloud.iga.requestForm.deleteRequestFormByName(name),
    notFound: (name) =>
      `Expected to find a single request form named '${name}', but 0 were found.`,
    several: (name) =>
      `Expected to find a single request form named '${name}', but 2 were found.`,
    wrapper: (name) => `Error deleting request form ${name}`,
  },
  {
    fn: 'deleteRequestTypeByName',
    lookup: new RegExp(`^${GOV}/requestTypes\\?`),
    object: (id, displayName) => ({ id, displayName, custom: true }),
    answer: iga,
    deleteUrl: (id) => `${GOV}/requestTypes/${id}`,
    run: (name) => frodo.cloud.iga.requestType.deleteRequestTypeByName(name),
    notFound: (name) =>
      `Expected to find a single request type named '${name}', but 0 were found.`,
    several: (name) =>
      `Expected to find a single request type named '${name}', but 2 were found.`,
    wrapper: (name) => `Error deleting request type ${name}`,
  },
  {
    fn: 'deleteScopeByName',
    lookup: new RegExp(`^${GOV}/scope\\?`),
    object: (id, name) => ({ id, name }),
    answer: iga,
    deleteUrl: (id) => `${GOV}/scope/${id}`,
    run: (name) => frodo.cloud.iga.scope.deleteScopeByName(name),
    notFound: (name) =>
      `Expected to find a single scope named '${name}', but 0 were found.`,
    several: (name) =>
      `Expected to find a single scope named '${name}', but 2 were found.`,
    wrapper: (name) => `Error deleting scope ${name}`,
  },
];

/** The tenant holds these objects, and every lookup answers all of them. */
function tenantHolds(family: Family, objects: unknown[]) {
  script = ({ method, url }) =>
    method === 'GET' && family.lookup.test(url)
      ? { data: family.answer(objects) }
      : undefined;
}

beforeEach(() => {
  calls.length = 0;
  script = undefined;
});

describe.each(FAMILIES)('$fn', (family) => {
  it('deletes the one object whose name is the typed name, although the lookup answers other objects too', async () => {
    tenantHolds(family, [
      family.object('id-other', 'other'),
      family.object('id-one', NAME),
      family.object('id-long', `${NAME}-longer`),
      family.object('id-filter', FILTER_NAME),
    ]);
    await family.run(NAME);
    expect(deletes().map((c) => c.url)).toEqual([family.deleteUrl('id-one')]);
  });

  it('deletes the one object whose name holds filter text, and only that one', async () => {
    tenantHolds(family, [
      family.object('id-other', 'other'),
      family.object('id-filter', FILTER_NAME),
    ]);
    await family.run(FILTER_NAME);
    expect(deletes().map((c) => c.url)).toEqual([
      family.deleteUrl('id-filter'),
    ]);
  });

  it('deletes nothing when no object has the typed name, although the lookup answers other objects (name with filter text)', async () => {
    tenantHolds(family, [
      family.object('id-other', 'other'),
      family.object('id-one', NAME),
    ]);
    const error = await failureOf(family.run(FILTER_NAME));
    expect(deletes()).toEqual([]);
    expect(error.message).toBe(
      family.wrapper?.(FILTER_NAME) ?? family.notFound(FILTER_NAME)
    );
    expect(messages(error)).toContain(family.notFound(FILTER_NAME));
  });

  it('deletes nothing when the lookup answers one object whose name is another name', async () => {
    tenantHolds(family, [family.object('id-one', NAME)]);
    const error = await failureOf(family.run('zz-absent'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound('zz-absent'));
  });

  it('does not take another case of the letters for the name', async () => {
    tenantHolds(family, [family.object('id-one', 'The-One')]);
    const error = await failureOf(family.run('the-one'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound('the-one'));
  });

  it('does not take a stored name that differs from the typed name by a blank at either end', async () => {
    tenantHolds(family, [
      family.object('id-trailing', `${NAME} `),
      family.object('id-leading', ` ${NAME}`),
    ]);
    const error = await failureOf(family.run(NAME));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound(NAME));
  });

  it('refuses when two objects have the typed name: nothing is deleted', async () => {
    tenantHolds(family, [
      family.object('id-one', NAME),
      family.object('id-two', NAME),
      family.object('id-other', 'other'),
    ]);
    const error = await failureOf(family.run(NAME));
    expect(deletes()).toEqual([]);
    expect(error.message).toBe(family.wrapper?.(NAME) ?? family.several(NAME));
    expect(messages(error)).toContain(family.several(NAME));
  });

  it('sends the lookup before any delete and sends no delete for a refused name', async () => {
    tenantHolds(family, [family.object('id-other', 'other')]);
    await failureOf(family.run(FILTER_NAME));
    expect(gets().length).toBeGreaterThan(0);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
});

describe('deleteInternalRoleByName asks for the name of the objects', () => {
  it('asks for the id and the name, because it compares the name', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteInternalRoleByName')!;
    tenantHolds(family, [family.object('id-one', NAME)]);
    await family.run(NAME);
    const lookup = gets().find((c) => family.lookup.test(c.url))!;
    const fields = new URL(lookup.url).searchParams.get('_fields');
    expect(fields?.split(',').sort()).toEqual(['_id', 'name']);
    expect(deletes().map((c) => c.url)).toEqual([family.deleteUrl('id-one')]);
  });

  it('does not delete the role of an answer that carries no name', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteInternalRoleByName')!;
    tenantHolds(family, [{ _id: 'id-one' }]);
    const error = await failureOf(family.run(NAME));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound(NAME));
  });
});

describe('deleteApplicationByName asks for the name of the applications', () => {
  const family = FAMILIES.find((f) => f.fn === 'deleteApplicationByName')!;

  it('asks for the id and the name, because it compares the name, and sends the filter as before', async () => {
    tenantHolds(family, [family.object('id-one', NAME)]);
    await family.run(NAME);
    const lookup = gets().find((c) => family.lookup.test(c.url))!;
    const url = new URL(lookup.url);
    expect(url.searchParams.get('_queryFilter')).toBe(`name eq '${NAME}'`);
    expect(url.searchParams.get('_fields')?.split(',').sort()).toEqual([
      '_id',
      'name',
    ]);
    expect(deletes().map((c) => c.url)).toEqual([family.deleteUrl('id-one')]);
  });

  it('does not delete the application of an answer that carries no name', async () => {
    tenantHolds(family, [{ _id: 'id-one' }]);
    const error = await failureOf(family.run(NAME));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound(NAME));
  });

  it('does not delete the application that a server answered for a name typed in another case', async () => {
    tenantHolds(family, [family.object('id-one', 'testLDAP')]);
    const error = await failureOf(family.run('TestLDAP'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound('TestLDAP'));
  });

  it('does not hold the name in the refusal of several applications with the name', async () => {
    tenantHolds(family, [
      family.object('id-one', NAME),
      family.object('id-two', NAME),
    ]);
    const error = await failureOf(family.run(NAME));
    expect(deletes()).toEqual([]);
    expect(error.message).not.toContain(NAME);
  });
});

describe('deleteApplicationOwnedObjectsByName asks for the same fields as the read', () => {
  const family = FAMILIES.find(
    (f) => f.fn === 'deleteApplicationOwnedObjectsByName'
  )!;

  it('sends the lookup that the read sends: the filter and the default fields', async () => {
    tenantHolds(family, [family.object('id-one', NAME)]);
    await family.run(NAME);
    const lookup = gets().find((c) => family.lookup.test(c.url))!;
    const url = new URL(lookup.url);
    expect(url.searchParams.get('_queryFilter')).toBe(`name eq '${NAME}'`);
    expect(url.searchParams.get('_fields')).toBe(
      'authoritative,connectorId,description,icon,mappingNames,name,ssoEntities,templateName,templateVersion,uiConfig,url'
    );
  });

  it('does not delete what another application owns when the lookup answers another application', async () => {
    tenantHolds(family, [family.object('id-other', 'other')]);
    const error = await failureOf(family.run('typed-name'));
    expect(deletes()).toEqual([]);
    expect(messages(error)).toContain(family.notFound('typed-name'));
  });
});

describe('readApplicationByName keeps the lookup as it was', () => {
  const family = FAMILIES.find((f) => f.fn === 'deleteApplicationByName')!;

  it('reads the application that a server answered for a name typed in another case', async () => {
    tenantHolds(family, [family.object('id-one', 'testLDAP')]);
    expect(await frodo.app.readApplicationByName('TestLDAP')).toEqual({
      _id: 'id-one',
      name: 'testLDAP',
    });
  });

  it('reads the only application that the lookup answered, whatever its name', async () => {
    tenantHolds(family, [family.object('id-other', 'other')]);
    expect(await frodo.app.readApplicationByName(NAME)).toEqual({
      _id: 'id-other',
      name: 'other',
    });
  });

  it('still says how many applications the lookup answered when there are several', async () => {
    tenantHolds(family, [
      family.object('id-one', NAME),
      family.object('id-other', 'other'),
    ]);
    const error = await failureOf(frodo.app.readApplicationByName(NAME));
    expect(messages(error)).toContain(
      `2 alpha realm applications '${NAME}' found`
    );
  });
});

describe('readInternalRoleByName shares the lookup of the delete', () => {
  it('reads the role of the typed name among the answered roles, and keeps the fields it was given', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteInternalRoleByName')!;
    tenantHolds(family, [
      family.object('id-other', 'other'),
      family.object('id-one', NAME),
    ]);
    expect(await frodo.role.readInternalRoleByName(NAME)).toEqual({
      _id: 'id-one',
      name: NAME,
    });
    const lookup = gets().find((c) => family.lookup.test(c.url))!;
    // the default fields already hold the name: the request is the one it was
    expect(new URL(lookup.url).searchParams.get('_fields')).toBe(
      'condition,description,name,privileges,temporalConstraints'
    );
  });

  it('adds the name to the fields of a caller that did not ask for it, and to no field list that already covers it', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteInternalRoleByName')!;
    tenantHolds(family, [family.object('id-one', NAME)]);
    // the facade type takes the name only: the fields are a parameter of the module function
    await readInternalRoleByName({
      roleName: NAME,
      fields: ['description'],
      state: frodo.state,
    });
    await readInternalRoleByName({
      roleName: NAME,
      fields: ['*'],
      state: frodo.state,
    });
    await readInternalRoleByName({
      roleName: NAME,
      fields: [],
      state: frodo.state,
    });
    const fields = gets()
      .filter((c) => family.lookup.test(c.url))
      .map((c) => new URL(c.url).searchParams.get('_fields'));
    // an empty list of fields asks for no field in particular: the name is not added to it
    expect(fields).toEqual(['description,name', '*', '']);
  });
});

describe('deleteScriptByName refuses several scripts with the name without naming it', () => {
  it('has a refusal that holds no name, where the read says how many scripts it found', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteScriptByName')!;
    tenantHolds(family, [
      family.object('id-one', NAME),
      family.object('id-two', NAME),
    ]);
    const error = await failureOf(family.run(NAME));
    expect(deletes()).toEqual([]);
    // the wrapper that names the call holds the name; the refusal under it does not
    expect(
      messages(error)
        .slice(1)
        .filter((message) => message.includes(NAME))
    ).toEqual([]);
    const read = await failureOf(frodo.script.readScriptByName(NAME));
    expect(messages(read)).toContain(`2 alpha realm scripts '${NAME}' found`);
  });
});

describe('readScriptByName shares the lookup of the delete', () => {
  it('reads the script of the typed name among the answered scripts', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteScriptByName')!;
    tenantHolds(family, [
      family.object('id-other', 'other'),
      family.object('id-one', NAME),
    ]);
    expect(await frodo.script.readScriptByName(NAME)).toEqual({
      _id: 'id-one',
      name: NAME,
    });
  });

  it('says not found when the answered scripts have other names', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteScriptByName')!;
    tenantHolds(family, [family.object('id-other', 'other')]);
    const error = await failureOf(frodo.script.readScriptByName(NAME));
    expect(messages(error)).toContain(`alpha realm script '${NAME}' not found`);
  });
});

describe('the lookup of the by-name deletes is sent as it was', () => {
  it('puts the typed name in the filter of the script lookup, encoded as before', async () => {
    const family = FAMILIES.find((f) => f.fn === 'deleteScriptByName')!;
    tenantHolds(family, [family.object('id-one', 'a script')]);
    await family.run('a script');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${AM}/scripts?_queryFilter=name+eq+%22a%20script%22`,
      `DELETE ${AM}/scripts/id-one`,
    ]);
  });
});

describe('deleteConfigEntitiesByType', () => {
  const CONFIG_LOOKUP = new RegExp(`^${IDM}/config\\?_queryFilter=`);
  const ids = [
    'sample/one',
    'sample/two',
    'sampler',
    'scheduler',
    'sample',
    'other/x',
  ];
  const holdsConfig = (list: string[]) => {
    script = ({ method, url }) =>
      method === 'GET' && CONFIG_LOOKUP.test(url)
        ? { data: { result: list.map((_id) => ({ _id })) } }
        : undefined;
  };

  it('deletes the entities of the type and no entity whose id only starts with the same letters, although the lookup answers all of them', async () => {
    holdsConfig(ids);
    const deleted = await frodo.idm.config.deleteConfigEntitiesByType('sample');
    expect(deletes().map((c) => c.url)).toEqual([
      `${IDM}/config/sample/one`,
      `${IDM}/config/sample/two`,
      `${IDM}/config/sample`,
    ]);
    expect(deleted).toHaveLength(3);
  });

  it('deletes nothing for a type that is only the beginning of the ids that the lookup answers', async () => {
    holdsConfig(ids);
    const deleted = await frodo.idm.config.deleteConfigEntitiesByType('sampl');
    expect(deletes()).toEqual([]);
    expect(deleted).toEqual([]);
  });

  it('deletes nothing for a type that holds filter text, although the lookup answers other entities', async () => {
    holdsConfig(ids);
    const deleted = await frodo.idm.config.deleteConfigEntitiesByType(
      "sample' or _id pr or '"
    );
    expect(deletes()).toEqual([]);
    expect(deleted).toEqual([]);
  });

  it('skips an entity whose id is not text, and still deletes the entities of the type', async () => {
    // a server answers ids as text; what the code does with one that is not: it is not an entity of the type, it is left out
    // before anything is requested, and the others are deleted (the filter does not throw)
    script = ({ method, url }) =>
      method === 'GET' && CONFIG_LOOKUP.test(url)
        ? {
            data: {
              result: [
                { _id: 5 },
                { _id: null },
                { _id: { value: 'sample/x' } },
                { _id: ['sample/y'] },
                {},
                { _id: 'sample/one' },
              ],
            },
          }
        : undefined;
    const deleted = await frodo.idm.config.deleteConfigEntitiesByType('sample');
    expect(deletes().map((c) => c.url)).toEqual([`${IDM}/config/sample/one`]);
    expect(deleted).toHaveLength(1);
  });

  it('deletes nothing for an empty type', async () => {
    holdsConfig(ids);
    await frodo.idm.config.deleteConfigEntitiesByType('');
    expect(deletes()).toEqual([]);
  });

  it('takes a type that ends in a slash as the prefix of its entities', async () => {
    holdsConfig(['external.idm/one', 'external.idm/two', 'external.idmx/one']);
    await frodo.idm.config.deleteConfigEntitiesByType('external.idm/');
    expect(deletes().map((c) => c.url)).toEqual([
      `${IDM}/config/external.idm/one`,
      `${IDM}/config/external.idm/two`,
    ]);
  });

  it('reports only the entities of the type to the result callback', async () => {
    holdsConfig(ids);
    const reported: unknown[] = [];
    await frodo.idm.config.deleteConfigEntitiesByType('sample', (error, r) => {
      reported.push(error ? 'error' : (r as { _id: string })._id);
    });
    expect(reported).toEqual(['deleted', 'deleted', 'deleted']);
    expect(deletes()).toHaveLength(3);
  });
});

describe('deleteOrphanedRequestFormAssignments', () => {
  const ASSIGNMENTS = new RegExp(
    `^${GOV}/requestFormAssignments\\?_queryFilter=`
  );
  const assignment = (objectId: string, formId = 'form-1') => ({
    formId,
    objectId,
  });
  // the tenant answers a lookup with all of these, whatever the filter asks for; nothing that they name exists, so all are orphans
  const held = [
    assignment('application/a/User/create'),
    assignment('application/abc/User/create'),
    assignment('workflow/w/node/n'),
    assignment('workflow/wx/node/n'),
    assignment('requestType/t'),
    assignment('requestType/tx'),
    // an object of another type that has the id that was given for the first part of the object id: it is not looked at
    assignment('workflow/a/node/n'),
    assignment('requestType/a'),
    assignment('application/w/User/create'),
  ];
  beforeEach(() => {
    script = ({ method, url }) => {
      if (method === 'GET' && ASSIGNMENTS.test(url)) {
        return { data: iga(held) };
      }
      if (method === 'GET' && url.startsWith(`${GOV}/workflow?`)) {
        return { data: iga([]) };
      }
      if (method === 'GET' && url.startsWith(`${GOV}/workflow/`)) {
        throw new AxiosError(
          'Request failed with status code 404',
          'ERR_BAD_REQUEST',
          undefined,
          undefined,
          {
            status: 404,
            statusText: 'Not Found',
            data: {},
            headers: {},
            config: {} as never,
          }
        );
      }
      if (method === 'GET' && url.startsWith(`${IDM}/managed/`)) {
        return { data: page([]) };
      }
      if (method === 'GET' && url.startsWith(`${GOV}/requestTypes`)) {
        return { data: iga([]) };
      }
      return undefined;
    };
  });

  const unassigned = () =>
    calls
      .filter((c) => c.method === 'POST' && c.url.includes('_action=unassign'))
      .map((c) => (c.body as { objectId: string }).objectId);

  it('removes the assignments of the application id that was given, and not those of an id that starts with it', async () => {
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      undefined,
      'a'
    );
    expect(unassigned()).toEqual(['application/a/User/create']);
  });

  it('removes the assignments of the workflow id that was given, and not those of an id that starts with it', async () => {
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      'w'
    );
    expect(unassigned()).toEqual(['workflow/w/node/n']);
  });

  it('removes the assignments of the request type id that was given, and not those of an id that starts with it', async () => {
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      undefined,
      undefined,
      't'
    );
    expect(unassigned()).toEqual(['requestType/t']);
  });

  it('looks at the assignments of every id that was given, and of no other', async () => {
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      'w',
      'a'
    );
    expect(unassigned().sort()).toEqual([
      'application/a/User/create',
      'workflow/w/node/n',
    ]);
  });

  it('removes nothing when the id that was given is only the beginning of the ids that the lookup answers', async () => {
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      undefined,
      'ab'
    );
    expect(unassigned()).toEqual([]);
  });

  it('keeps looking at every assignment when no id was given', async () => {
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments();
    expect(unassigned().sort()).toEqual(held.map((h) => h.objectId).sort());
  });
});
