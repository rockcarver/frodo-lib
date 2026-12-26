/**
 * Run tests
 *
 *        npm run test:only utils/secrets/Secrets
 *
 * The functions of `frodo.utils.secrets`: a value and a text are masked for a reader, an object is made safe for a file, and
 * one entry of a recording is cleared. All values here are made up.
 */
import { frodo } from '../../index';
import { buildCapabilityInventory } from '../../mcp/CapabilityRegistry';

const SECRET = 'made-up-secret-value-7b31c9';
// put together here, so that no source holds the shape of a key
const KEY_LINE = (which: 'BEGIN' | 'END') =>
  ['-----', which, ' PRIVATE KEY-----'].join('');
const PEM = `${KEY_LINE('BEGIN')}\n${'madeUpMaterial'.repeat(4)}\n${KEY_LINE('END')}`;

const secrets = () => frodo.utils.secrets;

describe('maskSecrets', () => {
  test('1: a copy of an object with its secrets replaced, the object unchanged', () => {
    const value = { name: 'a', config: { clientSecret: SECRET } };

    expect(secrets().maskSecrets(value)).toEqual({
      name: 'a',
      config: { clientSecret: '<redacted>' },
    });
    expect(value.config.clientSecret).toBe(SECRET);
  });

  test('2: a text, an error and a value that holds nothing secret', () => {
    const plain = { _id: 'a', enabled: true };

    expect(secrets().maskSecrets(`password=${SECRET}`)).toBe(
      'password=<redacted>'
    );
    expect(
      JSON.stringify(secrets().maskSecrets(new Error(`password=${SECRET}`)))
    ).not.toContain(SECRET);
    expect(secrets().maskSecrets(plain)).toBe(plain);
    expect(secrets().maskSecrets(7)).toBe(7);
  });

  test('3: what cannot be read is not handed back', () => {
    const value: Record<string, unknown> = { clientSecret: SECRET };
    value.self = value;

    expect(secrets().maskSecrets(value)).toBe('<redacted>');
  });
});

describe('maskSecretText', () => {
  test('1: the secrets of a text are replaced, the rest stays', () => {
    expect(
      secrets().maskSecretText(`login as ann with password=${SECRET} done`)
    ).toBe('login as ann with password=<redacted> done');
  });
});

describe('replaceSecrets', () => {
  test('1: a secret gets a reference, the object is unchanged', () => {
    const data = {
      userName: 'ann',
      password: SECRET,
      auth: { apiKey: SECRET, clientSecret: '&{esv.kept}' },
    };

    const safe = secrets().replaceSecrets({
      data,
      type: 'connector',
      name: 'ldap',
    });

    expect(safe.data).toEqual({
      userName: 'ann',
      password: '&{esv.connector.ldap.password}',
      auth: {
        apiKey: '&{esv.connector.ldap.auth.apikey}',
        clientSecret: '&{esv.kept}',
      },
    });
    expect(safe.replaced.map((one) => one.path.join('.'))).toEqual([
      'auth.apiKey',
      'password',
    ]);
    expect(data.password).toBe(SECRET);
    expect(JSON.stringify(safe)).not.toContain(SECRET);
  });

  test('2: a private key is replaced by what it holds, whatever its member is called', () => {
    const safe = secrets().replaceSecrets({
      data: {
        tls: PEM,
        jwkSet: JSON.stringify({ keys: [{ kty: 'oct', k: SECRET }] }),
        jwks: { keys: [{ kty: 'RSA', n: 'public', e: 'AQAB' }] },
      },
      type: 'agent',
      name: 'one',
    });

    expect(safe.data).toEqual({
      tls: '&{esv.agent.one.tls}',
      jwkSet: '&{esv.agent.one.jwkset}',
      jwks: { keys: [{ kty: 'RSA', n: 'public', e: 'AQAB' }] },
    });
  });

  test('3: a member that says password or key and is none stays', () => {
    const data = {
      headerPassword: 'X-Password',
      login: { overrides: { Password: 'Mot de passe' } },
      treeMapping: { resetPassword: 'ResetPassword' },
      attributeMap: [{ key: 'uid', value: 'userName' }],
      nameIdValueMap: [{ key: 'urn:x', value: 'mail' }],
    };

    const safe = secrets().replaceSecrets({ data, type: 'saml', name: 'sp' });

    expect(safe.data).toEqual(data);
    expect(safe.replaced).toEqual([]);
  });

  test('4: `key` anywhere else is a secret', () => {
    const safe = secrets().replaceSecrets({
      data: { remoteConnectorServers: [{ name: 'rcs', key: SECRET }] },
      type: 'connector.servers',
      name: 'all',
    });

    expect(JSON.stringify(safe.data)).not.toContain(SECRET);
    expect(safe.replaced).toHaveLength(1);
  });
});

describe('maskRecordingSecrets', () => {
  test('1: the secrets of an entry are replaced in place and their kinds are told, never a value', () => {
    const entry = {
      request: {
        url: 'https://openam-frodo-dev.forgeblocks.com/am/x',
        headers: [{ name: 'authorization', value: `Bearer ${SECRET}` }],
      },
      response: { headers: [], content: {} },
    };

    const found = secrets().maskRecordingSecrets(entry);

    expect(found).toEqual(['request header authorization']);
    expect(entry.request.headers[0].value).toBe('Bearer <redacted>');
    expect(secrets().maskRecordingSecrets(entry)).toEqual([]);
  });
});

describe('the rules for secrets are no capability', () => {
  test('1: none of them is offered to an MCP client', () => {
    const ids = buildCapabilityInventory(frodo, { includeUtils: true }).map(
      (capability) => capability.id
    );

    expect(ids.filter((id) => id.startsWith('utils.secrets'))).toEqual([]);
    expect(ids.some((id) => id.startsWith('utils.'))).toBe(true);
  });
});

describe('replaceKeySets', () => {
  const PRIVATE = { keys: [{ kty: 'RSA', n: 'n', e: 'AQAB', d: SECRET }] };

  test('1: a key set with private key material gets the placeholder of its variable, the object is unchanged', () => {
    const data = {
      _id: 'zz-client',
      jwkSet: JSON.stringify(PRIVATE),
      signEncOAuth2ClientConfig: { jwkSet: PRIVATE },
    };

    const safe = secrets().replaceKeySets({ data, id: 'zz-client' });

    expect(safe.data).toEqual({
      _id: 'zz-client',
      jwkSet: '${ZZ_CLIENT_JWKSET}',
      signEncOAuth2ClientConfig: { jwkSet: '${ZZ_CLIENT_JWKSET_2}' },
    });
    expect(safe.replaced).toEqual([
      { field: 'jwkSet', variable: 'ZZ_CLIENT_JWKSET', reason: 'secret' },
      {
        field: 'signEncOAuth2ClientConfig.jwkSet',
        variable: 'ZZ_CLIENT_JWKSET_2',
        reason: 'secret',
      },
    ]);
    expect(data.signEncOAuth2ClientConfig.jwkSet).toBe(PRIVATE);
    expect(JSON.stringify(safe)).not.toContain(SECRET);
  });

  test('2: a text that is no key set is not written, a public one stays, and the variable may be given', () => {
    expect(
      secrets().replaceKeySets({
        data: { jwkSet: PEM },
        id: 'a',
        variable: 'OWN_NAME',
      })
    ).toEqual({
      data: { jwkSet: '${OWN_NAME}' },
      replaced: [
        { field: 'jwkSet', variable: 'OWN_NAME', reason: 'unreadable' },
      ],
    });
    const data = { jwkSet: { keys: [{ kty: 'RSA', n: 'n', e: 'AQAB' }] } };
    expect(secrets().replaceKeySets({ data, id: 'a' })).toEqual({
      data,
      replaced: [],
    });
  });
});
