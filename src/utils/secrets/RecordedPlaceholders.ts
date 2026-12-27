/**
 * What record mode writes in the place of a credential where a recording keeps a value of its own shape, so that replayed code
 * can still read it, instead of the `<redacted>` of the rules that run after (`utils/PollyUtils.ts`).
 */
import { encode, isBase64Encoded } from '../Base64Utils';
import { BEARER_HEADER_VALUE } from './SecretShapes';

/** The members of a JSON body that are tokens, with what a recording holds for each. */
export const RECORDED_TOKEN_MEMBERS: ReadonlyMap<string, string> = new Map([
  ['access_token', '<access token>'],
  ['id_token', '<id token>'],
  ['tokenId', '<token id>'],
  // the state of an authentication flow, which refers to its session
  ['authId', '<auth id>'],
  ['accessKey', '<access key>'],
]);

/**
 * The value that a recording holds for a header that carries a credential.
 * @param {string} name the name of the header, in any case
 * @param {string} value the value of the header
 * @returns {string | undefined} the value to keep, undefined for a header that carries no credential of these
 */
export function recordedCredentialHeader(
  name: string,
  value: string
): string | undefined {
  switch (name.toUpperCase()) {
    // the sign-in of a user sends the password in a header of its own during /authenticate
    case 'X-OPENAM-PASSWORD':
      return '<password>';
    case 'AUTHORIZATION':
      return isBase64Encoded(value)
        ? encode('username:password')
        : value.replace(BEARER_HEADER_VALUE, 'Bearer <bearer token>');
    case 'X-API-KEY':
      return '<api key>';
    case 'X-API-SECRET':
      return '<api secret>';
    case 'COOKIE':
      return value.replace(/=[^;]*/g, '=<cookie>');
    case 'SET-COOKIE':
      // The first attribute should always be the cookie in this header, so only replace that attribute
      return value.replace(/=[^;]*/, '=<cookie>');
    default:
      return undefined;
  }
}
