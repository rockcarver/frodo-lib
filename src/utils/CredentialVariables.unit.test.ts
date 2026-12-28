/**
 * Run tests
 *
 *        npm run test:only -- src/utils/CredentialVariables
 *
 * The environment variables that hold credentials, Frodo's own and those of CI systems, cloud providers and package
 * registries, are never read for a name that a file holds: not for a placeholder `${NAME}` of a push, and not for the
 * variable that the value of a secret is looked up in. Every other variable is read, and the name of a variable that was
 * read is noted on the state. All values are made up, and every variable is put back after each test.
 *
 * Hermetic: no network, no files of the user; the source scan reads this repository only.
 */
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { runWorker } from '../../test/support/runWorkers';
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
  isPlatformCredentialEnvironmentVariable,
  readProcessEnvironment,
} from './CredentialVariables';
import { replaceEnvSpecificValues } from './ExportImportUtils';
import {
  CREDENTIAL_VARIABLES,
  PLATFORM_CREDENTIAL_VARIABLES,
} from './secrets/SecretNames';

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
const PLATFORM = [
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'CI_JOB_TOKEN',
  'CI_JOB_JWT',
  'CI_REPOSITORY_URL',
  'CI_REGISTRY_PASSWORD',
  'GITLAB_TOKEN',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AZURE_CLIENT_SECRET',
  'ARM_CLIENT_SECRET',
  'SYSTEM_ACCESSTOKEN',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_CREDENTIALS',
  'GCP_SA_KEY',
  'DOCKER_PASSWORD',
  'SSH_PRIVATE_KEY',
];
// names that a pipeline or a configuration gives its own values: they keep working
const OWN_NAMES = [
  'GOOGLE_CLIENT_SECRET',
  'GITHUB_CLIENT_SECRET',
  'AZURE_TENANT_ID',
  'AWS_REGION',
  'CI_ENVIRONMENT_NAME',
  'MY_GITHUB_TOKEN',
  'GITHUB_TOKEN_OF_MY_APP',
  'APP_ALPHA_MY_CLIENT_CLIENT_SECRET',
  'EMAIL_PROVIDER_AUTH_PASSWORD',
  'esv_github_token',
];

const before = new Map(
  [...CREDENTIALS, ...OTHERS, ...PLATFORM, ...OWN_NAMES].map((name) => [
    name,
    process.env[name],
  ])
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

describe('the credential variables of a CI system, a cloud provider or a package registry', () => {
  test.each(PLATFORM)('%s is one of them, in any case', (name) => {
    expect(isPlatformCredentialEnvironmentVariable(name)).toBe(true);
    expect(isPlatformCredentialEnvironmentVariable(name.toLowerCase())).toBe(
      true
    );
    // and it is none of Frodo's own
    expect(isCredentialEnvironmentVariable(name)).toBe(false);
  });

  test.each([...OWN_NAMES, ...OTHERS, 'constructor'])(
    '%s is not one of them',
    (name) => {
      expect(isPlatformCredentialEnvironmentVariable(name)).toBe(false);
    }
  );

  test('the list is written in upper case and shares no name with the list of Frodo', () => {
    const names = [...PLATFORM_CREDENTIAL_VARIABLES];
    expect(names).toEqual(names.map((name) => name.toUpperCase()));
    expect(names.filter((name) => CREDENTIAL_VARIABLES.has(name))).toEqual([]);
  });

  test.each(PLATFORM)('${%s} is not filled from the process', (name) => {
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
    expect(message).toContain(
      'a credential variable of a CI system, a cloud provider or a package registry'
    );
    expect(message).not.toContain('made-up-credential');
    expect(readProcessEnvironment(name)).toBeUndefined();
  });

  test('is not filled when the name is decoded from Base64 or stands for a whole value', () => {
    process.env.GITHUB_TOKEN = 'bWFkZS11cA==';
    for (const content of [
      '"${BASE64:GITHUB_TOKEN}"',
      '{"a":${GITHUB_TOKEN}}',
    ]) {
      expect(() => replaceWithValues(content, pushingState())).toThrow(
        'No value found for placeholder "GITHUB_TOKEN"'
      );
    }
  });

  test('a value that the caller put into the state under that name is used', () => {
    const state = pushingState();
    state.setEnv('GITHUB_TOKEN', 'made-up-given-value');
    process.env.GITHUB_TOKEN = 'made-up-credential';
    expect(
      replaceEnvSpecificValues({ content: '"${GITHUB_TOKEN}"', state })
    ).toBe('"made-up-given-value"');
    expect(state.getNamesTakenFromProcessEnvironment()).toEqual([]);
  });

  test.each(OWN_NAMES)('${%s} is filled from the process', (name) => {
    process.env[name] = 'made-up-own-value';
    expect(
      replaceEnvSpecificValues({
        content: `"\${${name}}"`,
        state: pushingState(),
      })
    ).toBe('"made-up-own-value"');
  });
});

describe('a name with a NUL or an = after the name of a variable', () => {
  // the system does not always take the name that it is asked for as it is written
  const NUL = String.fromCharCode(0);
  const LONGER = [NUL, `${NUL}abc`, '=', '=made'];

  describe.each(LONGER)('with %j after it', (tail) => {
    test.each([
      'GITHUB_TOKEN',
      'FRODO_SA_JWK',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_REGION',
    ])(
      '%s is not filled, also not from Base64 or for a whole value',
      (held) => {
        process.env[held] = 'made-up-value-of-the-process';
        const name = `${held}${tail}`;
        const state = pushingState();

        expect(readProcessEnvironment(name)).toBeUndefined();
        for (const content of [
          `"\${${name}}"`,
          `"\${BASE64:${name}}"`,
          `{"a":\${${name}}}`,
        ]) {
          expect(() => replaceWithValues(content, state)).toThrow(
            'No value found for placeholder'
          );
        }
        expect(state.getNamesTakenFromProcessEnvironment()).toEqual([]);
      }
    );
  });

  // the environment of the test runner is an object of its own: only a process shows what the system answers
  test('is not read in a process of its own, where the system answers for it', async () => {
    const held = ['GITHUB_TOKEN', 'FRODO_SA_JWK', 'AWS_REGION'];
    for (const name of held) process.env[name] = 'made-up-value';
    const longer = held.flatMap((name) =>
      LONGER.map((tail) => `${name}${tail}`)
    );

    const { read } = await runWorker<{ read: string[] }>(
      'processEnvironmentWorker.ts',
      { names: [...held, ...longer] }
    );

    // of all of them only the name that is on no list, exactly as it is
    expect(read).toEqual(['AWS_REGION']);
  }, 60000);

  test('only the exact name of a variable is read', () => {
    process.env.FRODO_TEST_PE_ONE = 'made-up-value';
    expect(readProcessEnvironment('FRODO_TEST_PE_ONE')).toBe('made-up-value');
    for (const name of ['FRODO_TEST_PE_ON', 'FRODO_TEST_PE_ONE ', '']) {
      expect(readProcessEnvironment(name)).toBeUndefined();
    }
  });
});

describe('the names of the variables that were taken from the process', () => {
  test('are noted once each, sorted, and hold no value', () => {
    process.env.GOOGLE_CLIENT_SECRET = 'made-up-own-value';
    process.env.AWS_REGION = 'made-up-own-value';
    const state = pushingState();
    state.setEnv('FRODO_TEST_PE_ONE', 'made-up-given-value');

    replaceEnvSpecificValues({
      content:
        '["${GOOGLE_CLIENT_SECRET}","${BASE64:AWS_REGION}","${GOOGLE_CLIENT_SECRET}","${FRODO_TEST_PE_ONE}","\\\\${NOT_FILLED}"]',
      state,
    });

    expect(state.getNamesTakenFromProcessEnvironment()).toEqual([
      'AWS_REGION',
      'GOOGLE_CLIENT_SECRET',
    ]);
    expect(
      JSON.stringify(state.getNamesTakenFromProcessEnvironment())
    ).not.toContain('made-up');
  });

  test('are those of a file of a file set too', () => {
    process.env.AWS_REGION = 'made-up-own-value';
    const state = pushingState();
    replaceWithValues('{"a":"${AWS_REGION}"}', state);
    expect(state.getNamesTakenFromProcessEnvironment()).toEqual(['AWS_REGION']);
  });

  test('are none when the switch is off or nothing was found', () => {
    process.env.AWS_REGION = 'made-up-own-value';
    const off = State({});
    const on = pushingState();
    for (const state of [off, on]) {
      expect(() =>
        replaceEnvSpecificValues({
          content: state === off ? '"${AWS_REGION}"' : '"${NOWHERE_AT_ALL}"',
          state,
        })
      ).toThrow('No value found for placeholder');
      expect(state.getNamesTakenFromProcessEnvironment()).toEqual([]);
    }
  });

  test('belong to one state, are forgotten on request and on reset, and are not copied with the configuration', () => {
    process.env.AWS_REGION = 'made-up-own-value';
    const state = pushingState();
    const fill = () =>
      replaceEnvSpecificValues({ content: '"${AWS_REGION}"', state });

    fill();
    expect(State({}).getNamesTakenFromProcessEnvironment()).toEqual([]);
    expect(
      State(state.getState()).getNamesTakenFromProcessEnvironment()
    ).toEqual([]);

    state.clearNamesTakenFromProcessEnvironment();
    expect(state.getNamesTakenFromProcessEnvironment()).toEqual([]);

    fill();
    state.reset();
    expect(state.getNamesTakenFromProcessEnvironment()).toEqual([]);
  });
});

describe('the value of a secret that is looked up in the process', () => {
  afterEach(() => {
    restoreAdapter();
    delete process.env.esv_frodo_test_pe_one;
  });

  const base64 = (text: string) => Buffer.from(text).toString('base64');

  // one secret by its id and all secrets of a file look their values up on their own
  async function sentFor(
    id: string,
    one = false,
    state = newState({ scope: 'fr:idm:* fr:idc:esv:*' }),
    mayFail = false
  ): Promise<string> {
    const requests = answer({ status: 200, data: {} });
    const imported = (one ? importSecret : importSecrets)({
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
      state,
    });
    // an id that no request can carry is refused after its value was looked up
    await (mayFail ? imported.catch(() => undefined) : imported);
    return JSON.stringify(seen(requests));
  }

  test('an ESV secret takes the variable of its name', async () => {
    process.env.esv_frodo_test_pe_one = 'made-up-value-of-the-process';
    expect(await sentFor('esv-frodo-test-pe-one')).toContain(
      base64('made-up-value-of-the-process')
    );
  });

  test.each([false, true])(
    'the name of a variable that was taken is noted (imported by its id: %s)',
    async (one) => {
      process.env.esv_frodo_test_pe_one = 'made-up-value-of-the-process';
      const state = newState({ scope: 'fr:idm:* fr:idc:esv:*' });

      await sentFor('esv-frodo-test-pe-one', one, state);

      expect(state.getNamesTakenFromProcessEnvironment()).toEqual([
        'esv_frodo_test_pe_one',
      ]);
    }
  );

  test.each([
    [`github-token${String.fromCharCode(0)}`, 'github_token'],
    [
      `esv-frodo-test-pe-one${String.fromCharCode(0)}x`,
      'esv_frodo_test_pe_one',
    ],
    [`frodo-password${String.fromCharCode(0)}`, 'frodo_password'],
  ])(
    'a secret whose id %j holds a NUL takes no variable of the process',
    async (id, name) => {
      const before = process.env[name];
      process.env[name] = 'made-up-credential';
      const state = newState({ scope: 'fr:idm:* fr:idc:esv:*' });
      try {
        for (const one of [false, true]) {
          const sent = await sentFor(id, one, state, true);
          expect(sent).not.toContain('made-up-credential');
          expect(sent).not.toContain(base64('made-up-credential'));
        }
        expect(state.getNamesTakenFromProcessEnvironment()).toEqual([]);
      } finally {
        if (before === undefined) delete process.env[name];
        else process.env[name] = before;
      }
    }
  );

  test.each([
    ['github-token', 'GITHUB_TOKEN'],
    ['CI-JOB-TOKEN', 'CI_JOB_TOKEN'],
    ['GITHUB-TOKEN=made', 'GITHUB_TOKEN'],
  ])(
    'a secret whose id %s names a credential variable of a platform takes the value of the file',
    async (id, name) => {
      const before = process.env[name];
      process.env[name] = 'made-up-credential';
      try {
        const sent = await sentFor(id);
        expect(sent).toContain(base64('made-up-value-of-the-file'));
        expect(sent).not.toContain(base64('made-up-credential'));
      } finally {
        if (before === undefined) delete process.env[name];
        else process.env[name] = before;
      }
    }
  );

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
