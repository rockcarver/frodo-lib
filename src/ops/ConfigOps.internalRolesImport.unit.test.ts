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
 * of the seven, and the seven are failed roles that the section reports as one error, `Error Importing Internal Roles`, with one
 * error nested for each of them (a section that fails is an error for the section, as it is for every section). What the full
 * import does with that error is what it does with the error of any section:
 *
 * - with a result callback, the error goes to the callback and the sections after it are imported (here: the themes of a realm);
 * - without one, the error is thrown at the end of the section and leaves `importFullConfiguration`, so no section after it is
 *   imported. The test shows it for the realm (no theme is requested, and the only request is the one of the other role); the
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

async function fullImport(data: any, resultCallback?: (error?: Error) => void) {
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
    await frodo.config.importFullConfiguration(
      data,
      OPTIONS,
      resultCallback as any
    );
  } catch (error) {
    return error as FrodoError;
  }
  return undefined;
}

const roleRequests = () =>
  calls
    .filter((call) => call.url.includes('/internal/role'))
    .map(
      (call) => `${call.method} ${call.url.slice(call.url.indexOf('/openidm'))}`
    );
const themeRequests = () => calls.filter((call) => /theme/i.test(call.url));

describe('importFullConfiguration of an export that holds the seven internal system roles', () => {
  test('without a result callback it throws Error Importing Internal Roles after the other role was imported, and imports no section after the roles', async () => {
    const error = await fullImport(exportData(true));

    expect(error).toBeInstanceOf(FrodoError);
    expect(error?.message).toBe('Error Importing Internal Roles');
    const section = error?.originalErrors[0] as FrodoError;
    expect(section.message).toBe('Error importing internal roles');
    expect(section.originalErrors).toHaveLength(7);
    expect(roleRequests()).toEqual(['PUT /openidm/internal/role/custom-1']);
    // nothing after the section: the realm is not imported, and the only request is the one of the other role
    expect(calls).toHaveLength(1);
    expect(themeRequests()).toEqual([]);
  });

  test('with a result callback it reports the same error once, and goes on with the realm', async () => {
    const reported: FrodoError[] = [];
    const error = await fullImport(exportData(true), (e) => {
      if (e) reported.push(e as FrodoError);
    });

    expect(error).toBeUndefined();
    const roles = reported.filter(
      (e) => e.message === 'Error Importing Internal Roles'
    );
    expect(roles).toHaveLength(1);
    expect(
      (roles[0].originalErrors[0] as FrodoError).originalErrors
    ).toHaveLength(7);
    expect(roleRequests()).toEqual(['PUT /openidm/internal/role/custom-1']);
    expect(themeRequests().length).toBeGreaterThan(0);
  });

  test('an export without the seven (made after the change) is not an error of the section', async () => {
    const reported: FrodoError[] = [];
    await fullImport(exportData(false), (e) => {
      if (e) reported.push(e as FrodoError);
    });

    expect(
      reported.filter((e) => e.message === 'Error Importing Internal Roles')
    ).toEqual([]);
    expect(roleRequests()).toEqual(['PUT /openidm/internal/role/custom-1']);
  });
});
