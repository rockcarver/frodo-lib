import axios from 'axios';
import FrodoLib from '../lib/FrodoLib';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import { SEVEN_SYSTEM_ROLE_IDS } from '../test/utils/InternalSystemRoleSpellings';
import { FrodoError } from './FrodoError';

/**
 * ConfigOps: a full import of an export that holds the internal system roles.
 *
 * Every export of the configuration that was made before the internal system roles were kept out of the regular role functions
 * holds the seven of them in `internalRole`. The section of the internal roles of a full import imports every role that is not one
 * of the seven. The refused roles are reported individually through the error-only callback of the section:
 *
 * - with a result callback, each error goes to the callback, the imported roles are returned, and the sections after it are
 *   imported (here: the themes of a realm);
 * - without one, all roles are tried, then a collected error leaves `importFullConfiguration`, so no section after it is
 *   imported. The test shows it for the realm (no theme is requested); the
 *   global sections that follow the internal roles are not reached for the same reason, which is the control flow of the function
 *   and not something that the data of this test could witness (it holds no later global section).
 * The test calls `importFullConfiguration` itself, against a fake HTTP client that answers every request and keeps it.
 * Mocked unit test: there are no recordings and no network.
 */

type Call = { method: string; url: string };
const calls: Call[] = [];

beforeEach(() => {
  calls.length = 0;
  axios.defaults.adapter = async (config: any) => {
    calls.push({
      method: String(config.method).toUpperCase(),
      url: String(config.url),
    });
    return {
      status: 200,
      statusText: 'ok',
      headers: {},
      config,
      data: { result: [], resultCount: 0, pagedResultsCookie: null, _id: 'x' },
    } as any;
  };
});
afterEach(restoreAdapter);

const role = (id: string) => ({
  _id: id,
  name: id,
  description: 'd',
  privileges: [],
  condition: null,
  temporalConstraints: [],
});

/** an export with a custom role, a theme in the realm alpha, and the seven roles when asked */
function exportData(withSystemRoles: boolean) {
  const ids = [...(withSystemRoles ? SEVEN_SYSTEM_ROLE_IDS : []), 'custom-1'];
  return {
    meta: {},
    global: {
      internalRole: Object.fromEntries(ids.map((id) => [id, role(id)])),
    },
    realm: {
      alpha: { theme: { 'theme-1': { _id: 'theme-1', name: 'theme-1' } } },
    },
  } as any;
}

const OPTIONS = {
  reUuidJourneys: false,
  reUuidScripts: false,
  reUuidCustomNodes: false,
  cleanServices: false,
  includeDefault: false,
  includeActiveValues: true,
  onlyCustom: false,
  includeStatic: true,
  includeDynamic: true,
} as any;

async function fullImport(
  data: any,
  resultCallback?: (error?: Error, result?: unknown) => void
) {
  const frodo = FrodoLib({
    host: 'https://openam-matrix.example.com/am',
    deploymentType: 'cloud',
    realm: 'alpha',
    bearerToken: {
      access_token: 'sample-token',
      token_type: 'Bearer',
      scope: 'fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 3600000,
    },
  } as any);
  try {
    return await frodo.config.importFullConfiguration(
      data,
      OPTIONS,
      resultCallback as any
    );
  } catch (error) {
    return error as FrodoError;
  }
}

const roleRequests = () =>
  calls
    .filter((call) => call.url.includes('/internal/role'))
    .map(
      (call) => `${call.method} ${call.url.slice(call.url.indexOf('/openidm'))}`
    );
const themeRequests = () => calls.filter((call) => /theme/i.test(call.url));

describe('importFullConfiguration of an export that holds the seven internal system roles', () => {
  test('without a result callback it imports custom roles, then throws the collected error and imports no later section', async () => {
    const error = await fullImport(exportData(true));

    expect(error).toBeInstanceOf(FrodoError);
    expect(error?.message).toBe('Error Importing Internal Roles');
    const section = error?.originalErrors[0] as FrodoError;
    expect(section.message).toBe('Error importing internal roles');
    expect(section.originalErrors.map((error) => error.message)).toEqual(
      SEVEN_SYSTEM_ROLE_IDS.map((id) => `Error updating internal role ${id}`)
    );
    expect(roleRequests()).toEqual(['PUT /openidm/internal/role/custom-1']);
    expect(themeRequests()).toEqual([]);
  });

  test.each([true, false])(
    'with a result callback it retains imported roles and reports each refusal separately (with realm: %s)',
    async (withRealm) => {
      const reported: FrodoError[] = [];
      const successes: unknown[] = [];
      const data = exportData(true);
      if (!withRealm) data.realm = {};
      const result = await fullImport(data, (e, value) => {
        if (e) reported.push(e as FrodoError);
        else successes.push(value);
      });

      expect(result).not.toBeInstanceOf(FrodoError);
      expect(
        reported
          .filter((e) => /internal role/i.test(e.message))
          .map((e) => e.message)
      ).toEqual(
        SEVEN_SYSTEM_ROLE_IDS.map((id) => `Error importing internal role ${id}`)
      );
      const importedRoles = [expect.objectContaining({ _id: 'x' })];
      expect(result).toContainEqual(importedRoles);
      expect(successes).toContainEqual(importedRoles);
      expect(successes).not.toContainEqual(
        expect.objectContaining({ _id: 'x' })
      );
      expect(roleRequests()).toEqual(['PUT /openidm/internal/role/custom-1']);
      expect(themeRequests().length > 0).toBe(withRealm);
    }
  );

  test('an export without the seven (made after the change) is not an error of the section', async () => {
    const reported: FrodoError[] = [];
    const result = await fullImport(exportData(false), (e) => {
      if (e) reported.push(e as FrodoError);
    });

    expect(reported.filter((e) => /internal role/i.test(e.message))).toEqual(
      []
    );
    expect(result).toContainEqual([expect.objectContaining({ _id: 'x' })]);
    expect(roleRequests()).toEqual(['PUT /openidm/internal/role/custom-1']);
  });

  test('an export with only refused roles reports them without returning a successful role section', async () => {
    const data = exportData(true);
    delete data.global.internalRole['custom-1'];
    data.realm = {};
    const reported: Error[] = [];

    const result = await fullImport(data, (error) => {
      if (error) reported.push(error);
    });

    expect(result).toEqual([]);
    expect(reported).toHaveLength(7);
    expect(roleRequests()).toEqual([]);
  });
});
