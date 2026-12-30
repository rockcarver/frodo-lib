/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.subConfigTenantData
 *
 * The values that the state holds are filled into what the caller hands in, never into what was read from the tenant
 * (https://github.com/rockcarver/frodo-lib/issues/1440): the import and the removal of one part of a config entity write
 * every other part back as the tenant holds it, also when it holds a literal `${NAME}` or a bare value that a value of
 * the state has.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import { importSubConfigEntity, removeSubConfigEntity } from './IdmConfigOps';

afterEach(restoreAdapter);

/** What the tenant holds, with a literal placeholder and bare values that are also values of the state. */
const HELD = {
  name: 'zion_held',
  note: '${ZZ_NAME}',
  escaped: '\\${ZZ_NAME}',
  flag: true,
  count: 5,
  word: 'common',
};

const OTHER = { name: 'zion_other', flag: true };

const VALUES = {
  ZZ_NAME: 'zz-filled-name',
  ZZ_FLAG: 'true',
  ZZ_COUNT: '5',
  ZZ_WORD: 'common',
};

function tenantHolding(objects: unknown[]) {
  const tenant = routedTenant({
    'GET /openidm/config/managed': { data: { _id: 'managed', objects } },
    'PUT *': { data: {} },
  });
  tenant.state.setEnvs(VALUES);
  return tenant;
}

const written = (tenant: ReturnType<typeof tenantHolding>) =>
  tenant.requests().find(({ method }) => method === 'PUT')?.body as {
    objects: unknown[];
  };

describe('one part of a config entity, with values in the state', () => {
  it('is filled when it is imported, and the other parts are written as the tenant holds them', async () => {
    const tenant = tenantHolding([HELD]);

    await importSubConfigEntity({
      entityId: 'managed',
      updatedSubConfigEntity: { name: 'zion_new', note: '${ZZ_NAME}' } as any,
      options: { validate: false },
      state: tenant.state,
    });

    expect(written(tenant).objects).toEqual([
      HELD,
      { name: 'zion_new', note: 'zz-filled-name' },
    ]);
  });

  it('is removed, and the other parts are written as the tenant holds them', async () => {
    const tenant = tenantHolding([HELD, OTHER]);

    await removeSubConfigEntity({
      entityId: 'managed',
      name: 'zion_other',
      state: tenant.state,
    });

    expect(written(tenant).objects).toEqual([HELD]);
  });
});
