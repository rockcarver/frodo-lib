/**
 * Run tests
 *
 *        npm run test:only FrodoError.hostUserInfo
 *
 * A host may be typed with user information
 * (`https://user:password@host/am`). The text of the error of a failed request
 * holds its URL, and a command line prints that text, which is then copied
 * into tickets and chats. So the text of an error holds neither the user name
 * nor the password, and its views (`JSON.stringify`, `inspect`) hold no
 * password. A URL without user information is written byte for byte.
 */
import { inspect } from 'util';
import { findFailedRequest } from '../utils/ExportImportUtils';
import { FrodoError } from './FrodoError';

const USER = 'hostuser';
const PASSWORD = 'Pw1canary';

const TYPED: Array<[string, string, string]> = [
  [
    'a user and a password',
    `https://${USER}:${PASSWORD}@openam-zion.example.com/am/json/serverinfo/*`,
    'https://openam-zion.example.com/am/json/serverinfo/*',
  ],
  [
    'an at sign in the password',
    `https://${USER}:p@${PASSWORD}@openam-zion.example.com/am`,
    'https://openam-zion.example.com/am',
  ],
  [
    'an upper-case scheme',
    `HTTPS://${USER}:${PASSWORD}@openam-zion.example.com/am`,
    'HTTPS://openam-zion.example.com/am',
  ],
  [
    'one slash after the scheme',
    `https:/${USER}:${PASSWORD}@openam-zion.example.com/am`,
    'https:/openam-zion.example.com/am',
  ],
  [
    'no scheme',
    `${USER}:${PASSWORD}@openam-zion.example.com/am`,
    'openam-zion.example.com/am',
  ],
];

function requestError(url: string): Error {
  return Object.assign(new Error('Request failed with status code 401'), {
    name: 'AxiosError',
    code: 'ERR_BAD_REQUEST',
    config: { url, method: 'get', headers: {} },
    response: { status: 401, data: { message: 'no' }, headers: {} },
  });
}

describe('the URL of a failed request with user information', () => {
  test.each(TYPED)('%s', (_what, typed, written) => {
    const error = new FrodoError('Error logging in', [requestError(typed)]);
    for (const text of [error.getCombinedMessage(), error.toString()]) {
      expect(text).toContain(`URL: ${written}\n`);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(USER);
    }
    // a view keeps the user name of a URL with two slashes and replaces the password
    for (const view of [JSON.stringify(error), inspect(error, { depth: 10 })]) {
      expect(view).not.toContain(PASSWORD);
    }
    expect(findFailedRequest(error)).toBe(`GET ${written}`);
  });

  test('a URL without user information is written byte for byte', () => {
    const url = 'https://openam-zion.example.com:8443/am/json/x?a=b@c';
    const error = new FrodoError('Error reading', [requestError(url)]);
    expect(error.getCombinedMessage()).toContain(`URL: ${url}\n`);
    expect(findFailedRequest(error)).toBe(`GET ${url}`);
  });
});
