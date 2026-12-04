import { FrodoError } from '../FrodoError';

/**
 * Refuses a value that does not start with the prefix of a type (a constant of the type). The list of the configuration entities
 * of a type is read with a filter on the start of the id (`_id sw 'emailTemplate'`, the filter that the platform answers for the
 * templates), and the answer can hold an entity whose id starts with the same letters and is not an object of the type: the delete
 * of the type does not touch it. This is a test of the type of an entity and not a guard of a request path: the request path
 * guard of `BaseApi` refuses a path that leaves its route, and a prefix is not a part of it.
 * @param {unknown} value the id of a listed entity
 * @param {string} prefix what the id of an object of the type starts with, including the slash; a constant of the type
 * @param {string} what what the id is, in words (for example `email template id`); a fixed text, never the id
 * @throws {FrodoError} if the value is not text that starts with the prefix; the message holds the prefix and not the value
 */
export function assertIdHasPrefix(
  value: unknown,
  prefix: string,
  what: string
): asserts value is string {
  if (typeof value !== 'string' || !value.startsWith(prefix)) {
    throw new FrodoError(
      `The ${what} does not start with ${JSON.stringify(prefix)}.`
    );
  }
}
