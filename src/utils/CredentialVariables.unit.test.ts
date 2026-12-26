/**
 * Run tests
 *
 *        npm run test:only -- src/utils/CredentialVariables
 *
 * The environment variables that hold Frodo's own credentials are never read for a name that a file holds: not for a
 * placeholder `${NAME}` of a push, and not for the variable that the value of a secret is looked up in. All values are
 * made up, and every variable is put back after each test.
 *
 * Hermetic: no network, no files of the user; the source scan reads this repository only.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { importSecret, importSecrets } from '../ops/cloud/SecretsOps';
import { replaceWithValues } from '../ops/internal/FileSetEngine';
import State from '../shared/State';
import {
  answer,
  newState,
  restoreAdapter,
  seen,
} from '../test/utils/FileSetTestKit';
import {
  isCredentialEnvironmentVariable,
  readProcessEnvironment,
} from './CredentialVariables';
import { replaceEnvSpecificValues } from './ExportImportUtils';

const CREDENTIALS = [
  'FRODO_SA_JWK',
  'FRODO_PASSWORD',
  'FRODO_NEW_PASSWORD',
  'FRODO_AMSTER_PRIVATE_KEY',
  'FRODO_AMSTER_PASSPHRASE',
  'FRODO_MASTER_KEY',
  'FRODO_EXPORT_KEY',
  'FRODO_LOG_KEY',
  'FRODO_LOG_SECRET',
  'FRODO_AUTHENTICATION_HEADER_OVERRIDES',
  'FRODO_CONFIGURATION_HEADER_OVERRIDES',
  'FRODO_MCP_AUTH_TOKEN',
  'FRODO_CI_PAT',
];
const OTHERS = ['FRODO_TEST_PE_ONE', 'FRODO_HOST', 'FRODO_REALM'];

const before = new Map(
  [...CREDENTIALS, ...OTHERS].map((name) => [name, process.env[name]])
);

afterEach(() => {
  for (const [name, value] of before) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function pushingState() {
  const state = State({});
  state.setUseProcessEnvironmentForPlaceholders(true);
  return state;
}

describe('the credential variables of Frodo', () => {
  test.each(CREDENTIALS)('%s is one of them, in any case', (name) => {
    expect(isCredentialEnvironmentVariable(name)).toBe(true);
    // Windows reads a variable of the process whatever the case of its name
    expect(isCredentialEnvironmentVariable(name.toLowerCase())).toBe(true);
  });

  test.each([...OTHERS, 'constructor', 'MY_PASSWORD', 'FRODO_PASSWORD_2'])(
    '%s is not one of them',
    (name) => {
      expect(isCredentialEnvironmentVariable(name)).toBe(false);
    }
  );

  test.each(CREDENTIALS)('%s is not read from the process', (name) => {
    process.env[name] = 'made-up-credential';
    expect(readProcessEnvironment(name)).toBeUndefined();
  });

  test('another variable is read, and only an own one', () => {
    process.env.FRODO_TEST_PE_ONE = 'made-up-value';
    expect(readProcessEnvironment('FRODO_TEST_PE_ONE')).toBe('made-up-value');
    expect(readProcessEnvironment('constructor')).toBeUndefined();
  });

  test('every variable that the library reads and whose name says it holds a credential is one of them', () => {
    const files = (folder: string): string[] =>
      readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
        const path = join(folder, entry.name);
        if (entry.isDirectory())
          return entry.name === 'test' ? [] : files(path);
        return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)
          ? [path]
          : [];
      });
    const read = new Set(
      files('src').flatMap((file) =>
        [
          ...readFileSync(file, 'utf8').matchAll(
            /process\.env(?:\.|\[['"])(FRODO_[A-Z_]*(?:JWK|PASSWORD|PASSPHRASE|PRIVATE_KEY|SECRET|TOKEN|_KEY|OVERRIDES))\b/g
          ),
        ].map((match) => match[1])
      )
    );
    expect(read.size).toBeGreaterThan(3);
    for (const name of read) {
      expect([name, isCredentialEnvironmentVariable(name)]).toEqual([
        name,
        true,
      ]);
    }
  });
});

describe('a placeholder that names a credential variable', () => {
  test.each(CREDENTIALS)('${%s} is not filled from the process', (name) => {
    process.env[name] = 'made-up-credential';
    let message = '';
    try {
      replaceEnvSpecificValues({
        content: `{"value":"\${${name}}"}`,
        state: pushingState(),
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`No value found for placeholder "${name}"`);
    expect(message).toContain("Frodo's own credential variables");
    expect(message).not.toContain('made-up-credential');
  });

  test('is not filled when the name is decoded from Base64', () => {
    process.env.FRODO_SA_JWK = 'bWFkZS11cA==';
    expect(() =>
      replaceEnvSpecificValues({
        content: '"${BASE64:FRODO_SA_JWK}"',
        state: pushingState(),
      })
    ).toThrow('No value found for placeholder "FRODO_SA_JWK"');
  });

  test('a value that the caller put into the state under that name is used', () => {
    const state = pushingState();
    state.setEnv('FRODO_PASSWORD', 'made-up-given-value');
    process.env.FRODO_PASSWORD = 'made-up-credential';
    expect(
      replaceEnvSpecificValues({ content: '"${FRODO_PASSWORD}"', state })
    ).toBe('"made-up-given-value"');
  });

  test('is not filled into a key set of a file of a file set either', () => {
    process.env.FRODO_SA_JWK = '{"kty":"oct","k":"made-up"}';
    expect(() =>
      replaceWithValues('{"jwkSet":"${FRODO_SA_JWK}"}', pushingState())
    ).toThrow('No value found for placeholder "FRODO_SA_JWK"');
  });
});

describe('the value of a secret that is looked up in the process', () => {
  afterEach(() => {
    restoreAdapter();
    delete process.env.esv_frodo_test_pe_one;
  });

  const base64 = (text: string) => Buffer.from(text).toString('base64');

  // one secret by its id and all secrets of a file look their values up on their own
  async function sentFor(id: string, one = false): Promise<string> {
    const requests = answer({ status: 200, data: {} });
    await (one ? importSecret : importSecrets)({
      secretId: id,
      importData: {
        secret: {
          [id]: {
            _id: id,
            activeValue: 'made-up-value-of-the-file',
            description: 'made up',
            encoding: 'generic',
            useInPlaceholders: true,
          } as never,
        },
      },
      options: { includeActiveValues: true, source: '' },
      state: newState({ scope: 'fr:idm:* fr:idc:esv:*' }),
    });
    return JSON.stringify(seen(requests));
  }

  test('an ESV secret takes the variable of its name', async () => {
    process.env.esv_frodo_test_pe_one = 'made-up-value-of-the-process';
    expect(await sentFor('esv-frodo-test-pe-one')).toContain(
      base64('made-up-value-of-the-process')
    );
  });

  test.each([
    ['FRODO_PASSWORD', false],
    ['FRODO-SA-JWK', false],
    ['frodo-master-key', false],
    ['FRODO_PASSWORD', true],
    ['frodo-master-key', true],
  ])(
    'a secret whose id %s names a credential variable takes the value of the file (imported by its id: %s)',
    async (id, one) => {
      const name = id.replaceAll('-', '_').toUpperCase();
      process.env[name] = 'made-up-credential';
      process.env[id.replaceAll('-', '_')] = 'made-up-credential';
      const sent = await sentFor(id, one);
      expect(sent).toContain(base64('made-up-value-of-the-file'));
      expect(sent).not.toContain('made-up-credential');
      expect(sent).not.toContain(base64('made-up-credential'));
    }
  );
});
