/**
 * Run tests
 *
 *        npm run test:only RawConfigOps.secrets
 *
 * The secrets of a raw configuration before a pull writes or prints it: every
 * secret gets the variable that a push fills, by the rule of the file sets, and
 * a secret that no variable can stand for refuses the configuration. No tenant
 * and no recording.
 */
import StateImpl from '../shared/State';
import RawConfigOps from './RawConfigOps';

const SECRET = 'placeholder-secret-0001';
const PRIVATE_KEY = [
  '-----BEGIN PRIVATE KEY-----',
  'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCplaceholder',
  '-----END PRIVATE KEY-----',
].join('\n');

const rawConfig = () => RawConfigOps(StateImpl({}));

/** The variable of a place of the configuration of a path, as a push reads it. */
const variableOf = (value: unknown): string => {
  expect(value).toMatch(/^\$\{RAW_[A-Z0-9_]+\}$/);
  return value as string;
};

describe('replaceRawConfigSecrets', () => {
  it('puts a variable in the place of a secret, says where, and leaves the given data as it was', () => {
    const data = {
      _id: 'external.email',
      host: 'smtp.example.com',
      auth: { enable: true, username: 'mailer', password: SECRET },
    };
    const given = structuredClone(data);
    const { data: safe, notices } = rawConfig().replaceRawConfigSecrets(
      '/openidm/config/external.email',
      data
    );
    expect(data).toEqual(given);
    const variable = variableOf((safe.auth as any).password);
    expect(variable).toContain('EXTERNAL_EMAIL');
    expect(safe).toEqual({
      ...given,
      auth: { ...given.auth, password: variable },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('auth.password');
    expect(notices[0]).toContain(variable);
    expect(JSON.stringify({ safe, notices })).not.toContain(SECRET);
  });

  it('gives one path written with or without its first slash one variable, and two paths two', () => {
    const variableAt = (path: string) =>
      rawConfig().replaceRawConfigSecrets(path, { password: SECRET }).data
        .password;
    expect(variableAt('/openidm/config/a')).toBe(
      variableAt('openidm/config/a')
    );
    expect(variableAt('openidm/config/a')).not.toBe(
      variableAt('openidm/config/b')
    );
  });

  it('keeps a reference, an empty value and an encrypted value of the tenant', () => {
    const data = {
      password: '&{esv.smtp.password}',
      clientSecret: '${SMTP_CLIENT_SECRET}',
      secret: '',
      apiKey: null,
      securityAnswer: {
        $crypto: {
          type: 'x-simple-encryption',
          value: { data: 'ciphertext' },
        },
      },
    };
    expect(
      rawConfig().replaceRawConfigSecrets('openidm/config/a', data)
    ).toEqual({ data, notices: [] });
  });

  it('takes a text that only looks like a placeholder for the secret that it is', () => {
    const { data } = rawConfig().replaceRawConfigSecrets('openidm/config/a', {
      password: '${not a name}',
    });
    variableOf(data.password);
  });

  it('puts a variable in the place of a post-quantum private key that is written as a text', () => {
    const priv = 'madeUpPrivateSeed'.repeat(3).slice(0, 43);
    const key = { kty: 'AKP', alg: 'ML-DSA-65', pub: 'made-up' };
    const { data } = rawConfig().replaceRawConfigSecrets('openidm/config/a', {
      signing: JSON.stringify({ ...key, priv }),
      verification: JSON.stringify(key),
    });
    variableOf(data.signing);
    expect(data.verification).toBe(JSON.stringify(key));
  });

  it('puts a variable in the place of a private key in base64, and keeps a public one', () => {
    const d = 'madeUpPrivateSeed'.repeat(3).slice(0, 43);
    const inBase64 = (key: object) =>
      Buffer.from(JSON.stringify(key)).toString('base64');
    const verification = inBase64({ kty: 'RSA', n: d, e: 'AQAB' });
    const { data } = rawConfig().replaceRawConfigSecrets('openidm/config/a', {
      signing: inBase64({ kty: 'RSA', n: 'made-up', d }),
      verification,
    });
    variableOf(data.signing);
    expect(data.verification).toBe(verification);
  });

  it('refuses a configuration with a secret that no variable can stand for, and names no value', () => {
    let thrown: Error | undefined;
    try {
      rawConfig().replaceRawConfigSecrets('openidm/config/endpoint/a', {
        source: `var key = "${PRIVATE_KEY}";`,
      });
    } catch (error) {
      thrown = error as Error;
    }
    expect(thrown?.message).toContain('openidm/config/endpoint/a');
    expect((thrown as any).getCombinedMessage()).toContain(
      'No file is written for it'
    );
    expect((thrown as any).getCombinedMessage()).not.toContain('MIIEvQ');
  });
});
