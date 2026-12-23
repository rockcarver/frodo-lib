/**
 * Run tests
 *
 *        npm run test:only RequestPathGuard.sources
 *
 * The request path guard is the only guard of a request path: no function of the library checks the path of a request on its
 * own for the same purpose, and none comes back. The names of the per-function checks that were removed appear in no source
 * file, the helper module that held them is gone, and the few files that still test a value with `isRequestSegment` or
 * `assertOneName` are the ones that keep a check that is not a path guard (the comparison of a key with a list of system
 * objects, the id contracts of a file set, the prefix of a type), each named here with what its check is for. A file that is
 * added to that list needs a reason in this file. Unit test: it reads the sources, no network, no recordings.
 */
import { productionSourceFiles, sourceText } from '../test/utils/SourceText';

/** the per-function path checks that the request path guard replaced */
const REMOVED = [
  'assertRequestSegment',
  'assertServiceId',
  'assertSecretStoreId',
  'assertConfigEntityId',
  'assertPrefixedSegment',
  'configEntityIdError',
  'isUnusablePathSegment',
  'assertUsableInRequestPath',
  'RequestPathIds',
];

/** the files that still use `isRequestSegment` or `assertOneName`, and why that is not a path guard */
const KEPT_CHECKS: Record<string, string> = {
  'api/ManagedObjectApi.ts':
    'the one-name precondition of the comparison of a type with the managed system object types',
  'api/InternalRoleApi.ts':
    'the one-name precondition of the comparison of an id (and of the `_id` of a body) with the internal system roles, and the refusal of a `;` in an id (the plain id of the record of the ids that a list gave)',
  'ops/AgentOps.ts':
    'the id contract of the parts of the file of an AI agent, which are written into IDM references, and the type of an agent of a file set',
  'ops/InternalRoleOps.ts':
    'the choice of the roles of a file set that have an id that a file can hold',
  'ops/ManagedObjectOps.ts':
    'the managed object type of a search of a pull of service objects: a type that is not one name is refused before any request, with its reason, and the check is the precondition of the comparison with the managed system object types, as in api/ManagedObjectApi.ts',
  'ops/ManagedObjectSchemaOps.ts':
    'the choice of the custom relationships that a pull can write and of the schema files that a push can send: a type or a property whose name cannot be one name of a request path is refused before any request, because the route of the schema of a property has no row in the guard, so that a `/` in the name would address a path below it',
  'ops/MappingOps.ts':
    'the choice of the new mappings of a file set that a pull can write: a name that cannot be one name of a request path is refused by the pull, because no push could send the file',
  'ops/cloud/EnvCertificatesOps.ts':
    'the choice of the certificates that a forced delete deactivates',
  'ops/internal/FileSetEngine.ts':
    'the id contract of a file set: the id that a file holds',
  'utils/RequestPathUtils.ts': 'the definition of one name itself',
};

/**
 * The files that call `assertPlainId`, and what each one checks: the id that a list of the tenant gave, or that a caller typed, for
 * the three groups of the decision record of the ids that a list gave (the deletes by name and of a whole list, the internal roles and
 * the services). The check is the one the request path guard leaves open on purpose (a `?` or a `;` in an id, a slash in a route
 * that has no row), so it is not a second guard of the same thing. A file that is added to this list needs a reason here.
 */
const PLAIN_ID_CHECKS: Record<string, string> = {
  'api/ScriptApi.ts': 'the id of a script that is deleted',
  'api/ServiceApi.ts':
    'the id of a service that is read or deleted (`federation/<name>` is the one id that holds a slash)',
  'ops/MappingOps.ts': 'the name of a new-style mapping that is deleted',
  'ops/NodeOps.ts':
    'the id of a custom node that is deleted, as it was given or listed, before the version suffix is added',
  'utils/RequestPathUtils.ts': 'the definition of a plain id itself',
};

describe('the request path guard is the only guard of a request path', () => {
  const files = productionSourceFiles();

  test('the sources are found', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files).toContain('utils/RequestPathGuard.ts');
    expect(files).toContain('api/RequestPathRefusal.ts');
  });

  test.each(REMOVED)('%s appears in no source file', (name) => {
    const found = files.filter((file) => sourceText(file).includes(name));
    expect(found).toEqual([]);
  });

  test('the helper module of the per-function checks is gone', () => {
    expect(files).not.toContain('ops/internal/RequestPathIds.ts');
  });

  test('the files that use isRequestSegment or assertOneName are the files that keep a check that is not a path guard', () => {
    const users = files.filter((file) =>
      /\b(isRequestSegment|assertOneName)\(/.test(sourceText(file))
    );
    expect(users).toEqual(Object.keys(KEPT_CHECKS).sort());
  });

  test('the files that call assertPlainId are the files that check the id that a list gave', () => {
    const users = files.filter((file) =>
      /\bassertPlainId\(/.test(sourceText(file))
    );
    expect(users).toEqual(Object.keys(PLAIN_ID_CHECKS).sort());
  });

  test('every instance generator registers the guard through the one function, and the one function is the one that tests use', () => {
    const base = sourceText('api/BaseApi.ts');
    expect(base).toContain("from './RequestPathRefusal'");
    expect(base).toContain('assertRequestPath(request.getUri(config));');
    // no other file builds an axios instance or reads the path of a request on its own
    expect(
      files.filter((file) => /\baxios\.create\(/.test(sourceText(file)))
    ).toEqual(['api/BaseApi.ts']);
  });
});
