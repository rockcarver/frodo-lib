import { isRequestSegment } from '../../utils/RequestPathUtils';
import { FrodoError } from '../FrodoError';

/**
 * The check that every `delete*` function of the ops layer runs on an id before it puts the id into the path of a request. A
 * request layer and the server behind it read more than one segment in a value that holds a slash or a backslash, a query in one
 * that holds `?`, and so on (see `isRequestSegment`), so a delete that is given such a value would act on another object than the
 * one that was named. The check refuses the value before any request is sent: no read, no progress output.
 *
 * The functions throw a `FrodoError` that has no code and whose message states what an id has to be and never holds the id: the id
 * is text that the caller or the tenant gave (it can hold characters that change what a terminal shows), and the caller knows it.
 * The label tells which id it is, in words of the library (`service id`), and never names an option of a command line.
 */

/** What one name is, in the words of a message: what `isRequestSegment` accepts. */
const NAME_RULES =
  'not empty, not "." or "..", not starting with ";", ".;" or "..;", with or without blanks before the ";", no slash, backslash, "?", "#", "%", control character or lone surrogate, and no blank at either end';

/**
 * Refuses a value that is not one segment of the path of a request.
 * @param {unknown} value the id that is about to be put into a request path
 * @param {string} what what the id is, in words (for example `service id`); it is part of the message, so it is a fixed text and never the id
 * @throws {FrodoError} if the value is not text that `isRequestSegment` accepts; the message does not hold the value
 */
export function assertRequestSegment(
  value: unknown,
  what: string
): asserts value is string {
  if (typeof value !== 'string' || !isRequestSegment(value)) {
    throw new FrodoError(`The ${what} is not one name (${NAME_RULES}).`);
  }
}

/**
 * Refuses a value that is not a prefix of a type (a constant of the type) followed by one segment of the path of a request: the
 * listed id of an object of a type that is kept as one configuration entity per object (`provisioner.openicf/<name>`).
 * @param {unknown} value the id that is about to be put into a request path
 * @param {string} prefix what the id starts with, including the slash; a constant of the type, never taken from the caller's input
 * @param {string} what what the id is, in words (for example `connector id`); a fixed text, never the id
 * @throws {FrodoError} if the value is not the prefix followed by one name; the message holds the prefix and not the value
 */
export function assertPrefixedSegment(
  value: unknown,
  prefix: string,
  what: string
): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.startsWith(prefix) ||
    !isRequestSegment(value.slice(prefix.length))
  ) {
    throw new FrodoError(
      `The ${what} is not the prefix ${JSON.stringify(prefix)} followed by one name (${NAME_RULES}).`
    );
  }
}

/** The prefix of the ids of the federation services of the global configuration (`federation/common`, `federation/multi`, `federation/saml2soapbinding`). */
const FEDERATION_SERVICE_PREFIX = 'federation/';

/**
 * Refuses a value that is not the id of a service of Access Management. The id of a service is one name. The one exception are
 * the federation services of the global configuration, whose ids hold one `/` by design (`federation/common`,
 * `federation/multi`, `federation/saml2soapbinding`): for a global service the id may also be `federation/` followed by one
 * name. Nothing else with a slash is an id, and a realm has no such service, so for a realm the id is one name.
 * @param {unknown} value the id that is about to be put into a request path
 * @param {boolean} globalConfig true if the service is a global service, false if it is a service of a realm
 * @param {string} what what the id is, in words (for example `service id`); a fixed text, never the id
 * @throws {FrodoError} if the value is not an id of a service; the message does not hold the value
 */
export function assertServiceId(
  value: unknown,
  globalConfig: boolean,
  what: string
): asserts value is string {
  if (typeof value === 'string') {
    if (isRequestSegment(value)) return;
    if (
      globalConfig &&
      value.startsWith(FEDERATION_SERVICE_PREFIX) &&
      isRequestSegment(value.slice(FEDERATION_SERVICE_PREFIX.length))
    ) {
      return;
    }
  }
  throw new FrodoError(
    globalConfig
      ? `The ${what} is not one name, or ${JSON.stringify(FEDERATION_SERVICE_PREFIX)} followed by one name (a name is: ${NAME_RULES}).`
      : `The ${what} is not one name (${NAME_RULES}).`
  );
}

/**
 * The type of secret store that has one store and no id: the request for it names the type and ends there, so the id of such a
 * store is not sent. The api layer keeps its own list of these types (`secretTypesThatIgnoreId` in `src/api/SecretStoreApi.ts`,
 * which is not exported), so the type is named here too; a test sends the delete for this type and shows that the request ends in
 * the type. A type that the api layer added to its list would need a line here.
 */
const SECRET_STORE_TYPES_WITHOUT_ID = [
  'EnvironmentAndSystemPropertySecretStore',
];

/**
 * Refuses a value that is not the id of a secret store, unless the store is of a type that has one store and no id: the request for
 * such a store does not hold the id, so it is not checked. The type of the store is checked by `assertRequestSegment`.
 * @param {unknown} value the id of the store that is about to be put into a request path
 * @param {unknown} secretStoreTypeId the type of the store, if it is known; a store of an unknown type has its id checked
 * @param {string} what what the id is, in words (for example `secret store id`); a fixed text, never the id
 * @throws {FrodoError} if the id is sent and is not one name; the message does not hold the value
 */
export function assertSecretStoreId(
  value: unknown,
  secretStoreTypeId: unknown,
  what: string
): void {
  if (
    typeof secretStoreTypeId === 'string' &&
    SECRET_STORE_TYPES_WITHOUT_ID.includes(secretStoreTypeId)
  ) {
    return;
  }
  assertRequestSegment(value, what);
}

/**
 * Refuses a value that is not the id of an IDM configuration entity: one name, or two names joined by one `/`. A configuration
 * entity is one document of the IDM `config` endpoint, and the ids of the ones that the platform keeps hold one slash by design
 * (`ui/configuration`, `ui.context/admin`, `servletfilter/cors`, `emailTemplate/welcome`, `schedule/x`). A third segment, an empty
 * one, and a `.` or `..` are refused.
 * @param {unknown} value the id that is about to be put into a request path
 * @param {string} what what the id is, in words (for example `config entity id`); a fixed text, never the id
 * @throws {FrodoError} if the value is not one name or two names joined by one slash; the message does not hold the value
 */
export function assertConfigEntityId(
  value: unknown,
  what: string
): asserts value is string {
  if (typeof value !== 'string') {
    throw configEntityIdError(what);
  }
  const segments = value.split('/');
  if (
    segments.length > 2 ||
    !segments.every((segment) => isRequestSegment(segment))
  ) {
    throw configEntityIdError(what);
  }
}

/**
 * The error of an id that is not the id of a configuration entity.
 * @param {string} what what the id is, in words; a fixed text
 * @returns {FrodoError} the error, without the id
 */
function configEntityIdError(what: string): FrodoError {
  return new FrodoError(
    `The ${what} is not one name, or two names joined by one "/" (a name is: ${NAME_RULES}).`
  );
}
