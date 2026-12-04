/**
 * Run tests
 *
 *        npm run test:only RequestPathPrecondition.unit
 *
 * The two small helpers that stay in the ops layer next to the request path guard: the precondition that a function that writes
 * before the request that carries an id asks the guard first (`assertPathBeforeWrites`: the same function that the interceptor of
 * every instance calls, so there is no second set of rules), and the test of the prefix of a type (`assertIdHasPrefix`: the
 * type of an entity, not a guard of a path). Unit test: no network, no recordings.
 */
import { RequestPathRefusedError } from '../../api/RequestPathRefusal';
import { FrodoError } from '../FrodoError';
import { assertIdHasPrefix } from './IdPrefix';
import { assertPathBeforeWrites } from './RequestPathPrecondition';

const URL_OF = (id: string) =>
  `https://openam-matrix.example.com/openidm/config/provisioner.openicf/${id}`;

describe('assertPathBeforeWrites asks the request path guard about a URL', () => {
  test.each(['..', '../x', 'a/..', '%2e%2e', 'a%2fb', 'a\\b', 'a%00b', 'a#b'])(
    'refuses %j as the last name of a connector entity, with the error of the guard',
    (id) => {
      let error: unknown;
      try {
        assertPathBeforeWrites(URL_OF(id));
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(RequestPathRefusedError);
      expect((error as RequestPathRefusedError).code).toBe(
        'REQUEST_PATH_REFUSED'
      );
    }
  );

  test.each(['Entra', 'ldap', 'a b', 'a.b', '...', 'a;b', 'a?b'])(
    'lets %j through',
    (id) => {
      expect(() => assertPathBeforeWrites(URL_OF(id))).not.toThrow();
    }
  );

  test('knows the table: a third name of a configuration entity is refused', () => {
    expect(() => assertPathBeforeWrites(URL_OF('a/b'))).toThrow(
      RequestPathRefusedError
    );
  });
});

describe('assertIdHasPrefix tests the type of a listed entity', () => {
  test('accepts an id that starts with the prefix', () => {
    expect(() =>
      assertIdHasPrefix(
        'provisioner.openicf/ldap',
        'provisioner.openicf/',
        'connector id'
      )
    ).not.toThrow();
    // the name after the prefix is not looked at: that is the business of the request path guard
    expect(() =>
      assertIdHasPrefix(
        'provisioner.openicf/../x',
        'provisioner.openicf/',
        'connector id'
      )
    ).not.toThrow();
  });

  test.each([
    'provisioner.openicf.connectorinfoprovider',
    'provisioner.openicf',
    'Provisioner.openicf/x',
    '',
    undefined,
    null,
    42,
    {},
  ])(
    'refuses %j with a FrodoError that holds the prefix and not the value',
    (value) => {
      let error: unknown;
      try {
        assertIdHasPrefix(value, 'provisioner.openicf/', 'connector id');
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(FrodoError);
      expect((error as FrodoError).message).toBe(
        'The connector id does not start with "provisioner.openicf/".'
      );
      expect((error as FrodoError).code).toBeUndefined();
    }
  );
});
