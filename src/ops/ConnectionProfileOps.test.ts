/**
 * Run tests
 *
 *        npm run test:only ConnectionProfileOps
 *
 * Note: FRODO_DEBUG=1 is optional and enables debug logging for some output
 * in case things don't function as expected
 */
import fs from 'fs';
import { homedir } from 'os';
import { FrodoError, state } from '../index';
import Constants from '../shared/Constants';
import * as ConnectionProfileOps from './ConnectionProfileOps';

const exampleHost = 'https://openam-tenant-name.forgeblocks.com/am';
const exampleUsername = 'frodo.baggins@shire.me';
const examplePassword = 'G@nd@lfTheW153';
const exampleConnectionProfile = {
  tenant: exampleHost,
  username: exampleUsername,
  encodedPassword: examplePassword,
  allowInsecureConnection: false,
  deploymentType: 'classic',
};

describe('ConnectionProfileOps', () => {
  const connectionProfilePath1 = `${homedir()}/connections1.json`;
  const connectionProfilePath2 = `${homedir()}/connections2.json`;
  const connectionProfilePath3 = `${homedir()}/connections3.json`;
  // Several tests below encrypt a password via saveConnectionProfile()
  // without setting FRODO_MASTER_KEY(_PATH); without an explicit path here,
  // DataProtection falls back to the real ~/.frodo/masterkey.key, reading
  // (and, since the credential-file-permissions fix, chmod'ing) a real
  // developer's actual master key. Route every test in this file through
  // its own throwaway key instead.
  const testMasterKeyPath = `${homedir()}/masterkey-connectionprofileops-test.key`;

  // delete all connection profile files before running the tests
  beforeAll(() => {
    try {
      fs.unlinkSync(connectionProfilePath1);
    } catch (error) {
      // ignore
    }
    try {
      fs.unlinkSync(connectionProfilePath2);
    } catch (error) {
      // ignore
    }
    try {
      fs.unlinkSync(connectionProfilePath3);
    } catch (error) {
      // ignore
    }
    try {
      fs.unlinkSync(testMasterKeyPath);
    } catch (error) {
      // ignore
    }
  });

  beforeEach(() => {
    fs.writeFileSync(connectionProfilePath1, JSON.stringify({}));
    fs.writeFileSync(connectionProfilePath2, JSON.stringify({}));
    fs.writeFileSync(connectionProfilePath3, JSON.stringify({}));
    state.setMasterKeyPath(testMasterKeyPath);
  });

  // clean up all connection profile files after running the tests
  afterAll(() => {
    try {
      fs.unlinkSync(connectionProfilePath1);
    } catch (error) {
      // ignore
    }
    try {
      fs.unlinkSync(connectionProfilePath2);
    } catch (error) {
      // ignore
    }
    try {
      fs.unlinkSync(connectionProfilePath3);
    } catch (error) {
      // ignore
    }
    try {
      fs.unlinkSync(testMasterKeyPath);
    } catch (error) {
      // ignore
    }
  });

  describe('findConnectionProfiles()', () => {
    test('1: Find connection profile by alias', async () => {
      const tenant = exampleHost;
      const alias = 'unique-alias';
      const host = alias;
      const connectionProfiles = {
        [tenant]: {
          ...exampleConnectionProfile,
          alias,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfiles, null, 2)
      );

      const connections = ConnectionProfileOps.findConnectionProfiles({
        connectionProfiles,
        host,
        state,
      });
      expect(connections).toHaveLength(1);
      expect(connections[0].tenant).toBe(tenant);
      expect(connections[0].alias).toBe(alias);
    });

    test('2: Default to substring matching after failing to find connection profile by alias', async () => {
      const tenant = exampleHost;
      const host = 'name';
      const connectionProfiles = {
        [tenant]: {
          ...exampleConnectionProfile,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfiles, null, 2)
      );

      const connections = ConnectionProfileOps.findConnectionProfiles({
        connectionProfiles,
        host,
        state,
      });
      expect(connections).toHaveLength(1);
      expect(connections[0].tenant).toBe(tenant);
    });

    test('3: Fail to find a match by alias or substring', async () => {
      const host = 'nonexistent';
      const tenant = exampleHost;
      const connectionProfiles = {
        [tenant]: {
          ...exampleConnectionProfile,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfiles, null, 2)
      );

      const connections = ConnectionProfileOps.findConnectionProfiles({
        connectionProfiles,
        host,
        state,
      });
      expect(connections).toHaveLength(0);
    });

    test('4: Never match on a falsy host, even against a profile with no alias set', async () => {
      // Regression test: `profile.alias === host` used to be `true` for
      // `undefined === undefined` against the first alias-less profile
      // (the common case, since alias is optional), silently resolving an
      // absent host to an arbitrary saved profile instead of reporting
      // that no host was specified at all.
      const tenant = exampleHost;
      const connectionProfiles = {
        [tenant]: {
          ...exampleConnectionProfile,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfiles, null, 2)
      );

      expect(
        ConnectionProfileOps.findConnectionProfiles({
          connectionProfiles,
          host: undefined,
          state,
        })
      ).toHaveLength(0);
      expect(
        ConnectionProfileOps.findConnectionProfiles({
          connectionProfiles,
          host: '',
          state,
        })
      ).toHaveLength(0);
    });
  });

  describe('saveConnectionProfile()', () => {
    test('1: Create connection profiles in location from state field', async () => {
      const host = exampleHost;
      const user = exampleUsername;
      const password = examplePassword;

      state.setHost(host);
      state.setDeploymentType(Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY);
      // Even though IGA is not part of forgeops deployments, we want to check it is not set to the connection profile
      state.setIsIGA(true);
      state.setUsername(user);
      state.setPassword(password);
      state.setConnectionProfilesPath(connectionProfilePath1);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });
      expect(fs.existsSync(connectionProfilePath1)).toBeTruthy();
      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(connections).toBeTruthy();
      expect(connections[host]).toBeTruthy();
      expect(connections[host].deploymentType).toEqual(
        Constants.FORGEOPS_DEPLOYMENT_TYPE_KEY
      );
      expect(connections[host].isIGA).toBeUndefined();
      expect(connections[host].username).toEqual(user);
      expect(connections[host].encodedPassword).toBeTruthy();
    });

    test(`2: Create connection profiles in location from env ${Constants.FRODO_MASTER_KEY_PATH_KEY}`, async () => {
      const host = exampleHost;
      const user = exampleUsername;
      const password = examplePassword;
      // set the hard-coded master key
      process.env[Constants.FRODO_CONNECTION_PROFILES_PATH_KEY] =
        connectionProfilePath2;

      state.setHost(host);
      state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
      // this test is not about the rule on upper environments: no host here is signed in to
      state.setAllowLocalMasterKey(true);
      state.setIsIGA(true);
      state.setUsername(user);
      state.setPassword(password);
      state.setConnectionProfilesPath('');
      await ConnectionProfileOps.saveConnectionProfile({ host, state });
      expect(ConnectionProfileOps.getConnectionProfilesPath({ state })).toEqual(
        connectionProfilePath2
      );
      expect(fs.existsSync(connectionProfilePath2)).toBeTruthy();
      const connections: ConnectionProfileOps.ConnectionsFileInterface =
        JSON.parse(fs.readFileSync(connectionProfilePath2, 'utf8'));
      expect(connections).toBeTruthy();
      expect(connections[host]).toBeTruthy();
      expect(connections[host].deploymentType).toEqual(
        Constants.CLOUD_DEPLOYMENT_TYPE_KEY
      );
      expect(connections[host].isIGA).toEqual(true);
      expect(connections[host].username).toEqual(user);
      expect(connections[host].encodedPassword).toBeTruthy();
    });

    test(`3: Use Master Key from env ${Constants.FRODO_MASTER_KEY_KEY}`, async () => {
      const host = exampleHost;
      const user = exampleUsername;
      const password = examplePassword;
      const masterKey = 'bxnQlhcU5VfyDs+BBPhRhK09yHaNtdIIk85HUMKBnqg=';
      // set the hard-coded master key
      process.env[Constants.FRODO_MASTER_KEY_KEY] = masterKey;

      state.setHost(host);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);
      // Even though IGA is not part of classic deployments, we want to check it is not set to the connection profile
      state.setIsIGA(false);
      state.setUsername(user);
      state.setPassword(password);
      state.setConnectionProfilesPath(connectionProfilePath3);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });
      expect(fs.existsSync(connectionProfilePath3)).toBeTruthy();
      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath3, 'utf8')
      );
      expect(connections).toBeTruthy();
      expect(connections[host]).toBeTruthy();
      expect(connections[host].deploymentType).toEqual(
        Constants.CLASSIC_DEPLOYMENT_TYPE_KEY
      );
      expect(connections[host].isIGA).toBeUndefined();
      expect(connections[host].username).toEqual(user);
      expect(connections[host].encodedPassword).toBeTruthy();
    });

    test(`4: Save a new connection with a unique alias`, async () => {
      const host = exampleHost;
      const alias = 'unique-alias';
      const user = exampleUsername;
      const password = examplePassword;

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      state.setAlias(alias);
      state.setUsername(user);
      state.setPassword(password);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });
      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(connections[host]).toBeTruthy();
      expect(connections[host].alias).toEqual(alias);
      expect(connections[host].username).toEqual(user);
      expect(connections[host].encodedPassword).toBeTruthy();
    });

    test(`5: Fail to save a new connection with a conflicting alias`, async () => {
      const host1 = 'https://openam-tenant1.forgeblocks.com/am';
      const host2 = 'https://openam-tenant2.forgeblocks.com/am';
      const alias = 'conflicting-alias';
      const user = exampleUsername;
      const password = examplePassword;

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host1);
      state.setAlias(alias);
      state.setUsername(user);
      state.setPassword(password);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);
      await ConnectionProfileOps.saveConnectionProfile({ host: host1, state });

      state.setHost(host2);
      state.setAlias(alias);
      state.setUsername(user);
      state.setPassword(password);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);

      try {
        await ConnectionProfileOps.saveConnectionProfile({
          host: host2,
          state,
        });
      } catch (e) {
        expect(e).toBeInstanceOf(FrodoError);
        const error = e as FrodoError;
        expect(error.message).toBe('Error saving connection profile');
        expect(error.originalErrors[0]?.message).toBe(
          `Alias '${alias}' is already in use by connection profile '${host1}'. Please use a unique alias.`
        );
      }
      expect.assertions(3);
    });

    test(`6: Save an existing connection again with its own alias`, async () => {
      const host = exampleHost;
      const alias = 'own-alias';

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      state.setAlias(alias);
      state.setUsername(exampleUsername);
      state.setPassword(examplePassword);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });

      // the second save updates the profile, it does not conflict with itself
      state.setLogApiKey('example-log-api-key-id');
      state.setLogApiSecret('example-log-api-secret');
      await ConnectionProfileOps.saveConnectionProfile({ host, state });

      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(Object.keys(connections)).toEqual([host]);
      expect(connections[host].alias).toEqual(alias);
      expect(connections[host].logApiKey).toEqual('example-log-api-key-id');
      expect(connections[host].encodedLogApiSecret).toBeTruthy();

      state.setLogApiKey(undefined);
      state.setLogApiSecret(undefined);
    });

    test(`7: Save an existing connection addressed by its alias with that same alias`, async () => {
      const host = exampleHost;
      const alias = 'addressed-by-alias';

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      state.setAlias(alias);
      state.setUsername(exampleUsername);
      state.setPassword(examplePassword);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });

      state.setHost(alias);
      await ConnectionProfileOps.saveConnectionProfile({ host: alias, state });

      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(Object.keys(connections)).toEqual([host]);
      expect(connections[host].alias).toEqual(alias);
    });

    test(`8: Fail to give an existing connection the alias of another connection`, async () => {
      const host1 = 'https://openam-tenant1.forgeblocks.com/am';
      const host2 = 'https://openam-tenant2.forgeblocks.com/am';
      const alias1 = 'first-alias';
      const alias2 = 'second-alias';

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setUsername(exampleUsername);
      state.setPassword(examplePassword);
      state.setDeploymentType(Constants.CLASSIC_DEPLOYMENT_TYPE_KEY);
      state.setHost(host1);
      state.setAlias(alias1);
      await ConnectionProfileOps.saveConnectionProfile({ host: host1, state });
      state.setHost(host2);
      state.setAlias(alias2);
      await ConnectionProfileOps.saveConnectionProfile({ host: host2, state });

      // host2 exists and holds alias2; taking alias1 from host1 must still fail
      state.setAlias(alias1);
      await expect(
        ConnectionProfileOps.saveConnectionProfile({ host: host2, state })
      ).rejects.toMatchObject({
        originalErrors: [
          expect.objectContaining({
            message: `Alias '${alias1}' is already in use by connection profile '${host1}'. Please use a unique alias.`,
          }),
        ],
      });

      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(connections[host1].alias).toEqual(alias1);
      expect(connections[host2].alias).toEqual(alias2);
    });
  });

  describe('loadConnectionProfileByHost()', () => {
    test('1: Populates log API credentials on state from a saved profile', async () => {
      const host = exampleHost;
      const user = exampleUsername;
      const password = examplePassword;
      const logApiKey = 'example-log-api-key-id';
      const logApiSecret = 'example-log-api-secret';

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
      state.setUsername(user);
      state.setPassword(password);
      state.setLogApiKey(logApiKey);
      state.setLogApiSecret(logApiSecret);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });

      // Simulate a fresh session: clear everything loadConnectionProfileByHost
      // is responsible for repopulating, the same way it would be unset before
      // a generic `frodo.login.getTokens()` call (e.g. MCP server startup).
      state.setUsername(null);
      state.setPassword(null);
      state.setLogApiKey(null);
      state.setLogApiSecret(null);

      await ConnectionProfileOps.loadConnectionProfileByHost({ host, state });

      expect(state.getUsername()).toEqual(user);
      expect(state.getPassword()).toEqual(password);
      expect(state.getLogApiKey()).toEqual(logApiKey);
      expect(state.getLogApiSecret()).toEqual(logApiSecret);
    });

    test('2: Leaves log API credentials unset when the profile has none', async () => {
      const host = exampleHost;
      const user = exampleUsername;
      const password = examplePassword;

      state.setConnectionProfilesPath(connectionProfilePath2);
      state.setHost(host);
      state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
      state.setUsername(user);
      state.setPassword(password);
      state.setLogApiKey(null);
      state.setLogApiSecret(null);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });

      state.setLogApiKey(null);
      state.setLogApiSecret(null);
      delete process.env.FRODO_LOG_KEY;
      delete process.env.FRODO_LOG_SECRET;

      await ConnectionProfileOps.loadConnectionProfileByHost({ host, state });

      expect(state.getLogApiKey()).toBeFalsy();
      expect(state.getLogApiSecret()).toBeFalsy();
    });

    test('3: Populates PingOne platform connection fields on state from a saved profile', async () => {
      const host = exampleHost;
      const pingOneEnvironmentId = 'example-pingone-env-id';
      const pingOneRegion = 'NA';
      const pingOneClientId = 'example-pingone-client-id';
      const pingOneClientSecret = 'example-pingone-client-secret';

      state.setConnectionProfilesPath(connectionProfilePath3);
      state.setHost(host);
      state.setDeploymentType(Constants.CLOUD_DEPLOYMENT_TYPE_KEY);
      state.setUsername(exampleUsername);
      state.setPassword(examplePassword);
      state.setPingOneEnvironmentId(pingOneEnvironmentId);
      state.setPingOneRegion(pingOneRegion);
      state.setPingOneClientId(pingOneClientId);
      state.setPingOneClientSecret(pingOneClientSecret);
      await ConnectionProfileOps.saveConnectionProfile({ host, state });

      // simulate a fresh session: clear everything loadConnectionProfileByHost is responsible for repopulating
      state.setPingOneEnvironmentId(null);
      state.setPingOneRegion(null);
      state.setPingOneClientId(null);
      state.setPingOneClientSecret(null);
      delete process.env.FRODO_PINGONE_ENV_ID;
      delete process.env.FRODO_PINGONE_REGION;
      delete process.env.FRODO_PINGONE_CLIENT_ID;
      delete process.env.FRODO_PINGONE_CLIENT_SECRET;

      await ConnectionProfileOps.loadConnectionProfileByHost({ host, state });

      expect(state.getPingOneEnvironmentId()).toEqual(pingOneEnvironmentId);
      expect(state.getPingOneRegion()).toEqual(pingOneRegion);
      expect(state.getPingOneClientId()).toEqual(pingOneClientId);
      expect(state.getPingOneClientSecret()).toEqual(pingOneClientSecret);
    });
  });

  describe('setConnectionProfileAlias()', () => {
    test(`1: Set unique alias for existing connection profile`, async () => {
      const host = exampleHost;
      const alias = 'unique-alias';
      const connectionProfile = {
        [host]: {
          ...exampleConnectionProfile,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfile, null, 2)
      );

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      state.setAlias(alias);
      await ConnectionProfileOps.setConnectionProfileAlias({
        host,
        alias,
        state,
      });
      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(connections[host]).toBeTruthy();
      expect(connections[host].alias).toEqual(alias);
    });

    test(`2: Fail to set a conflicting alias to an existing connection profile`, async () => {
      const host1 = 'https://openam-tenant1.forgeblocks.com/am';
      const host2 = 'https://openam-tenant2.forgeblocks.com/am';
      const alias = 'conflicting-alias';

      const connectionProfiles = {
        [host1]: {
          ...exampleConnectionProfile,
          tenant: host1,
        },
        [host2]: {
          ...exampleConnectionProfile,
          tenant: host2,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfiles, null, 2)
      );

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host1);
      state.setAlias(alias);
      await ConnectionProfileOps.setConnectionProfileAlias({
        host: host1,
        alias,
        state,
      });

      state.setHost(host2);
      try {
        await ConnectionProfileOps.setConnectionProfileAlias({
          host: host2,
          alias,
          state,
        });
      } catch (e) {
        expect(e).toBeInstanceOf(FrodoError);
        const error = e as FrodoError;
        expect(error.message).toBe(
          `Alias '${alias}' is already in use by connection profile '${host1}'. Please use a unique alias.`
        );
      }
      expect.assertions(2);
    });
  });

  describe('deleteConnectionProfileAlias()', () => {
    test(`1: Delete the alias of an existing connection profile`, async () => {
      const host = exampleHost;
      const alias = 'unique-alias';

      const connectionProfile = {
        [host]: {
          ...exampleConnectionProfile,
          alias: alias,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfile, null, 2)
      );

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      await ConnectionProfileOps.deleteConnectionProfileAlias({
        host,
        state,
      });
      const connections = JSON.parse(
        fs.readFileSync(connectionProfilePath1, 'utf8')
      );
      expect(connections[host]).toBeTruthy();
      expect(connections[host].alias).toBeUndefined();
    });

    test(`2: Fail to delete the nonexistent alias of an exisiting connection profile`, async () => {
      const host = exampleHost;
      const connectionProfile = {
        [host]: {
          ...exampleConnectionProfile,
        },
      };
      fs.writeFileSync(
        connectionProfilePath1,
        JSON.stringify(connectionProfile, null, 2)
      );

      state.setConnectionProfilesPath(connectionProfilePath1);
      state.setHost(host);
      try {
        await ConnectionProfileOps.deleteConnectionProfileAlias({
          host,
          state,
        });
      } catch (e) {
        expect(e).toBeInstanceOf(FrodoError);
        const error = e as FrodoError;
        expect(error.message).toBe(
          `No alias is set for connection profile '${host}'`
        );
      }
      expect.assertions(2);
    });
  });
});
