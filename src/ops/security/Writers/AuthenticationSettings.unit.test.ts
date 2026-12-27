/**
 * Run tests
 *
 *        npm run test:only AuthenticationSettings.unit
 *
 * The writer of the authentication settings of a realm, against a loopback
 * tenant: the request that it makes, the realm it makes it for, and what it
 * refuses to send. No recording, no tenant.
 */
import {
  authenticationSettings,
  startSecurityLoopback,
  type SecurityLoopback,
} from '../../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../../FrodoError';
import type { SecuritySourceName } from '../SecurityTypes';
import { createSecuritySourceWriter } from './index';

const REALM_PATH =
  '/am/json/realms/root/realms/alpha/realm-config/authentication';
const CLEAR = 'placeholder-shared-secret-0004';
let tenant: SecurityLoopback;
beforeEach(async () => {
  tenant = await startSecurityLoopback();
});
afterEach(async () => tenant.close());

/** The writer for the realm alpha, from a state whose own realm is another one. */
const writerOf = () => {
  const frodo = tenant.frodo({ realm: 'bravo' });
  const writer = createSecuritySourceWriter({
    source: 'authn-settings',
    realm: '/alpha',
    state: frodo.state,
  });
  if (!writer) throw new Error('no writer');
  return { frodo, writer };
};

describe('the registry of writers', () => {
  it('has a writer for the authentication settings and for the journeys, and for no other source', () => {
    const { frodo } = writerOf();
    const others: SecuritySourceName[] = [
      'session-service',
      'oauth2-provider',
      'oauth2-clients',
      'password-policy',
    ];
    for (const source of others)
      expect(
        createSecuritySourceWriter({
          source,
          realm: '/alpha',
          state: frodo.state,
        })
      ).toBeUndefined();
    expect(
      createSecuritySourceWriter({
        source: undefined,
        realm: '/alpha',
        state: frodo.state,
      })
    ).toBeUndefined();
  });
});

describe('the writer of the authentication settings', () => {
  it('reads the whole object of the realm it was made for, and leaves the realm of the state alone', async () => {
    const { frodo, writer } = writerOf();
    expect(await writer.read()).toEqual(tenant.held.alpha);
    expect(tenant.requests).toEqual([{ method: 'GET', path: REALM_PATH }]);
    expect(frodo.state.getRealm()).toBe('bravo');
  });

  it('sends the whole object it is given without its revision, once, to the settings of that realm and not to the global settings', async () => {
    const { frodo, writer } = writerOf();
    const body = { ...authenticationSettings(), extra: 'kept' };
    const given = structuredClone(body);
    await writer.write(body);
    const { _rev, ...sent } = given;
    expect(_rev).toBe('1');
    expect(tenant.requests).toEqual([
      { method: 'PUT', path: REALM_PATH, body: sent },
    ]);
    expect(tenant.held.alpha).toEqual({ ...sent, _rev: '1+' });
    // the object of the caller is left as it was
    expect(body).toEqual(given);
    expect(frodo.state.getRealm()).toBe('bravo');
  });

  it('leaves out the revision of the object only, not a member of that name below it', async () => {
    const { writer } = writerOf();
    const body: Record<string, any> = authenticationSettings();
    body.trees._rev = 'kept';
    await writer.write(body);
    expect((tenant.requests[0].body as Record<string, any>).trees._rev).toBe(
      'kept'
    );
  });

  it('sends the object as it is, a shared secret reference included', async () => {
    const { writer } = writerOf();
    const body = authenticationSettings();
    await writer.write(body);
    expect(
      (tenant.requests[0].body as Record<string, any>).security.sharedSecret
    ).toEqual({ $string: '&{am.authentication.shared.secret}' });
  });

  it('lets the failure of the request through, as an error', async () => {
    const { writer } = writerOf();
    tenant.writes.push({ status: 500 });
    await expect(writer.write(authenticationSettings())).rejects.toBeInstanceOf(
      FrodoError
    );
    expect(tenant.requests.map((request) => request.method)).toEqual(['PUT']);
  });
});

describe('what the writer refuses to send', () => {
  const withSecret = (secret: unknown, where: 'security' | 'defaults') => {
    const body: Record<string, any> = authenticationSettings();
    if (where === 'security') body.security.sharedSecret = secret;
    else body.defaults = { security: { sharedSecret: secret } };
    return body;
  };
  it.each([
    ['a text', CLEAR],
    ['a number', 7],
    ['a list', [CLEAR]],
    ['an object of another shape', { value: CLEAR }],
    ['an object with a second member', { $string: '&{ok}', more: 1 }],
    ['a reference with a default', '&{name|default}'],
    ['a reference with text around it', 'x&{name}'],
  ])('%s in either place of the shared secret', async (_what, secret) => {
    const { writer } = writerOf();
    for (const where of ['security', 'defaults'] as const) {
      const body = withSecret(secret, where);
      const reason = writer.refuse(body);
      expect(reason).toContain('never written in the clear');
      expect(reason).toContain(
        where === 'security' ? 'security.sharedSecret' : 'defaults.security'
      );
      // the sentence names the place and holds no value
      expect(reason).not.toContain(CLEAR);
      await expect(writer.write(body)).rejects.toBeInstanceOf(FrodoError);
    }
    expect(tenant.requests).toEqual([]);
  });

  it.each([
    ['null', null],
    ['a reference', '&{am.authentication.shared.secret}'],
    [
      'a reference in an object',
      { $string: '&{am.authentication.shared.secret}' },
    ],
  ])('accepts %s as the shared secret', async (_what, secret) => {
    const { writer } = writerOf();
    const body = withSecret(secret, 'security');
    expect(writer.refuse(body)).toBeUndefined();
    await writer.write(body);
    expect(tenant.requests.map((request) => request.method)).toEqual(['PUT']);
  });

  it.each([
    ['null', null],
    ['a list', []],
    ['a text', 'settings'],
    ['a number', 1],
    ['nothing', undefined],
  ])('%s instead of an object, with no request', async (_what, whole) => {
    const { writer } = writerOf();
    expect(writer.refuse(whole)).toBe(
      'The authentication settings are not an object'
    );
    await expect(writer.write(whole)).rejects.toBeInstanceOf(FrodoError);
    expect(tenant.requests).toEqual([]);
  });
});
