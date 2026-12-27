/**
 * A governance tenant in memory, for the unit tests of request forms and request types: no network, no recordings. It answers the
 * requests of the two api modules as a tenant does, in the points that those tests rest on:
 * - a `PUT` of a request form that does not exist creates one with an id of the tenant's choice;
 * - a request form or request type that does not exist answers 404;
 * - an object has at most one request form, so assigning a form to it takes it from the form that had it;
 * - the assignments are found by the start of the object id.
 */
type Json = Record<string, any>;

export type FakeCall = { method: string; path: string; body?: any };

const notFound = (message: string) =>
  Object.assign(new Error(message), {
    response: { status: 404, data: { message } },
  });

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export function createFakeGovernance() {
  const forms = new Map<string, Json>();
  const types = new Map<string, Json>();
  let assignments: { formId: string; objectId: string }[] = [];
  const calls: FakeCall[] = [];
  /** requests that fail, by `METHOD path` */
  const failures = new Set<string>();
  let created = 0;

  const page = (result: Json[]) => ({
    result: copy(result),
    resultCount: result.length,
    totalCount: result.length,
  });

  function search(path: string, filter: string): Json[] {
    if (filter === 'true') {
      return path === 'requestForms'
        ? [...forms.values()]
        : path === 'requestTypes'
          ? [...types.values()]
          : assignments;
    }
    if (path === 'requestForms') {
      const name = /^name eq "(.*)"$/.exec(filter);
      if (name) return [...forms.values()].filter((f) => f.name === name[1]);
      const type = /^categories\/requestType eq "(.*)"$/.exec(filter);
      if (type) {
        return [...forms.values()].filter(
          (f) => f.categories?.requestType === type[1]
        );
      }
    }
    if (path === 'requestFormAssignments') {
      const formId = /^formId eq "(.*)"$/.exec(filter);
      if (formId) return assignments.filter((a) => a.formId === formId[1]);
      const prefix = /^\(objectId sw "(.*)"\)$/.exec(filter);
      if (prefix) {
        return assignments.filter((a) => a.objectId.startsWith(prefix[1]));
      }
    }
    throw new Error(`the fake tenant cannot answer ${path} ${filter}`);
  }

  function answer(method: string, url: string, body?: any): any {
    const parsed = new URL(url);
    const path = parsed.pathname.replace('/iga/governance/', '');
    calls.push({
      method,
      path: path + (parsed.searchParams.get('_action') ? '?action' : ''),
      ...(body !== undefined && { body: copy(body) }),
    });
    if (failures.has(`${method} ${path}`)) {
      throw Object.assign(new Error('refused'), {
        response: { status: 500, data: { message: 'refused' } },
      });
    }
    const [collection, id] = path.split('/').map(decodeURIComponent);
    if (collection === 'requestFormAssignments') {
      if (method === 'GET') {
        return page(
          search(collection, parsed.searchParams.get('_queryFilter'))
        );
      }
      const { formId, objectId } = body;
      assignments = assignments.filter((a) => a.objectId !== objectId);
      if (parsed.searchParams.get('_action') === 'assign') {
        if (!forms.has(formId)) throw notFound(`Request Form ${formId}`);
        const type = /^requestType\/(.*)$/.exec(objectId);
        if (type && !types.has(type[1])) {
          throw notFound(`Request Type ${type[1]}`);
        }
        assignments.push({ formId, objectId });
      }
      return { formId, objectId };
    }
    const store = collection === 'requestForms' ? forms : types;
    if (method === 'GET' && !id) {
      return page(search(collection, parsed.searchParams.get('_queryFilter')));
    }
    if (method === 'GET') {
      if (!store.has(id)) throw notFound(`Object not found with ID: ${id}`);
      return copy(store.get(id));
    }
    if (method === 'PUT' && collection === 'requestForms') {
      const newId = store.has(id) ? id : `new-form-${++created}`;
      store.set(newId, { ...copy(body), id: newId });
      return copy(store.get(newId));
    }
    if (method === 'PUT' || method === 'POST') {
      const key = id ?? body.id;
      store.set(key, { ...copy(body), id: key });
      return copy(store.get(key));
    }
    if (method === 'PATCH') {
      if (!store.has(id)) throw notFound("Request Type Id doesn't exist");
      for (const op of body) {
        if (op.field === '/workflow/id') {
          store.get(id).workflow = {
            ...store.get(id).workflow,
            id: op.value,
          };
        }
      }
      return copy(store.get(id));
    }
    throw new Error(`the fake tenant cannot answer ${method} ${path}`);
  }

  const send =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: any }> => ({
      data: answer(method, url, method === 'GET' ? undefined : body),
    });

  return {
    /** stands in for every `generate...Api` of the request layer */
    api: () => ({
      get: async (url: string) => ({ data: answer('GET', url) }),
      put: send('PUT'),
      post: send('POST'),
      patch: send('PATCH'),
      delete: send('DELETE'),
    }),
    calls,
    failures,
    forms,
    types,
    assignmentsOf: (formId: string): string[] =>
      assignments
        .filter((a) => a.formId === formId)
        .map((a) => a.objectId)
        .sort(),
    addForm(form: Json, ...objectIds: string[]) {
      forms.set(form.id, copy(form));
      for (const objectId of objectIds) {
        assignments = assignments.filter((a) => a.objectId !== objectId);
        assignments.push({ formId: form.id, objectId });
      }
    },
    addType(type: Json) {
      types.set(type.id, copy(type));
    },
    /** an assignment as it stands, also one that names a form that is gone */
    addAssignment(formId: string, objectId: string) {
      assignments.push({ formId, objectId });
    },
    writes: (): string[] =>
      calls
        .filter((c) => c.method !== 'GET')
        .map((c) => `${c.method} ${c.path}`),
    reset() {
      forms.clear();
      types.clear();
      assignments = [];
      calls.length = 0;
      failures.clear();
      created = 0;
    },
  };
}
