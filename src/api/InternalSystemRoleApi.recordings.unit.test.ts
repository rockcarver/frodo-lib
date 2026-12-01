import fs from 'node:fs';
import path from 'node:path';
import {
  INTERNAL_SYSTEM_ROLE_IDS,
  isInternalSystemRoleId,
} from './InternalSystemRoleApi';

/**
 * InternalSystemRoleApi: the list of the internal system roles against what tenants answered.
 *
 * The list is a snapshot of the roles that the platform defines itself, so it is checked against recorded answers of the
 * list of internal roles. A recording is read as data, as other tests do: nothing here replays one and nothing is written.
 * The recordings that are read are the full export of a Cloud tenant that held no custom role, whose answer to the list of
 * internal roles holds exactly the seven roles, and the read of the internal roles of a Cloud tenant that holds one custom
 * role, whose answer holds six of the seven and the custom role (its id is a uuid, whatever it grants).
 * Unit test: there is no network.
 */

const RECORDINGS = path.resolve(process.cwd(), 'src/test/mock-recordings');
const FULL_EXPORT = path.join(
  RECORDINGS,
  'ConfigOps_2138586609/Cloud-Tests_2178067211/exportFullConfiguration_221463303/1-Export-everything-with-string-arrays-decoding-variables-including-journey-coordinates-a_2200088734/recording.har'
);
const READ_ROLES = path.join(
  RECORDINGS,
  'InternalRoleOps_2094519708/readInternalRoles_1491997246/1-Read-internal-roles_2521945934/recording.har'
);

/** The roles (id and name) of the first answer to the list of internal roles in a recording. */
function rolesIn(recording: string): { _id: string; name: string }[] {
  const har = JSON.parse(fs.readFileSync(recording, 'utf8'));
  for (const entry of har.log.entries) {
    if (
      entry.request.method === 'GET' &&
      /\/openidm\/internal\/role\?_queryFilter=true/.test(entry.request.url)
    ) {
      return JSON.parse(entry.response.content.text).result;
    }
  }
  throw new Error(`no list of internal roles in ${recording}`);
}

describe('the list of internal system role ids, against recorded answers', () => {
  test('the roles that a Cloud tenant that holds no custom role answers with are exactly the list', () => {
    const roles = rolesIn(FULL_EXPORT);
    expect(roles.map((role) => role._id).sort()).toEqual(
      [...INTERNAL_SYSTEM_ROLE_IDS].sort()
    );
    // the id and the name of a built-in role are one text
    for (const role of roles) expect(role.name).toBe(role._id);
  });

  test('of the roles that a tenant with one custom role answers with, six are system roles and the custom role is not', () => {
    const roles = rolesIn(READ_ROLES);
    const system = roles.filter((role) => isInternalSystemRoleId(role._id));
    expect(system).toHaveLength(6);
    const custom = roles.filter((role) => !isInternalSystemRoleId(role._id));
    expect(custom.map((role) => role.name)).toEqual(['test-internal-role']);
  });
});
