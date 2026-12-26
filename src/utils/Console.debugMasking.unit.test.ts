/**
 * Run tests
 *
 *        npm run test:only Console.debugMasking
 *
 * The debug output of the library goes through one function, and what it hands
 * to the handler holds no credential: the values of sensitive names and what is
 * a credential by its shape are replaced, in a text as in an object. A message
 * that holds none is handed on as it is. All values are made up.
 */
import StateImpl from '../shared/State';
import { debugMessage } from './Console';

const SECRET = 'made-up-secret-value-4f9a2c71';
const JWT = `eyJ0eXAiOiJKV1QifQ.${Buffer.from('{"sub":"made-up"}').toString('base64url')}.c2lnbmF0dXJl`;

function handed(message: unknown): any {
  const state = StateImpl({});
  const written: unknown[] = [];
  state.setDebugHandler((value) => written.push(value));
  debugMessage({ message: message as string, state });
  return written[0];
}

const textOf = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value);

describe('debug output holds no credential', () => {
  test.each([
    ['a session value', `end [tokenId=${SECRET}]`],
    ['a password', `login with password=${SECRET}`],
    ['a bearer value', `header Authorization: Bearer ${SECRET}`],
    ['a member of a JSON text', `profile: {"clientSecret":"${SECRET}"}`],
    ['a token of its own', `refreshed ${JWT}`],
    ['the password of a URL', `request https://user:${SECRET}@host.example/am`],
    ['an authenticate answer', { tokenId: SECRET, successUrl: '/enduser' }],
    ['a nested member', { config: { client: { clientSecret: SECRET } } }],
    ['a header pair', { name: 'x-api-key', value: SECRET }],
    ['a text in an object', { line: `password=${SECRET}` }],
    ['an error', new Error(`rejected password=${SECRET}`)],
  ])('%s', (_what, message) => {
    const written = textOf(handed(message));

    expect(written).not.toContain(SECRET);
    expect(written).not.toContain(JWT);
    expect(written).toContain('<redacted>');
  });

  test.each([
    'TokenCacheOps.saveToken: start [tokenType=userSession]',
    'AuthenticateOps.getTokens: end with tokens',
    'ScriptOps.readScript: start [scriptId=1234]',
  ])('a line without a credential is handed on as it is: %s', (message) => {
    expect(handed(message)).toBe(message);
  });

  test('a JSON object at the end of a line stays JSON and keeps what holds nothing', () => {
    const written = handed(
      `profile: ${JSON.stringify({ password: '<present>', idmHost: null, clientSecret: SECRET }, null, 2)}`
    );

    expect(JSON.parse(written.slice(written.indexOf('{')))).toEqual({
      password: '<present>',
      idmHost: null,
      clientSecret: '<redacted>',
    });
  });

  test('an object without a credential is handed on as it is', () => {
    const message = { _id: 'a', enabled: true, scopes: ['openid'] };

    expect(handed(message)).toBe(message);
  });
});
