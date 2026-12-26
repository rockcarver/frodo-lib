/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.exportValues
 *
 * An export of IDM configuration puts `${NAME}` in the place of the values that the state holds. A value is found in what
 * a string or a member name holds, also a value with a quote, a backslash or a line break, which JSON writes otherwise
 * (https://github.com/rockcarver/frodo-lib/issues/1413), and an import with the same values gives back what was exported.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  substituteEnvParams,
  unSubstituteEnvParams,
} from '../utils/ExportImportUtils';
import {
  exportConfigEntities,
  exportConfigEntity,
  importConfigEntities,
  readSubConfigEntity,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const VALUES = {
  API_KEY: 'ab"cd',
  PATH_VALUE: 'C:\\zion\\neo',
  PEM: 'line one\nline two\ttab',
  PLAIN: 'matrix.example.com',
  EMPTY: '',
  COUNT: '5',
  FLAG: 'true',
};

const ENTITY = {
  _id: 'zion',
  apiKey: 'ab"cd',
  path: 'run C:\\zion\\neo now',
  pem: 'line one\nline two\ttab',
  host: 'https://matrix.example.com/am',
  'ab"cd': ['ab"cd', 'n'],
  count: 5,
  flag: true,
  word: 'n5',
};

const NAMED = {
  _id: 'zion',
  apiKey: '${API_KEY}',
  path: 'run ${PATH_VALUE} now',
  pem: '${PEM}',
  host: 'https://${PLAIN}/am',
  '${API_KEY}': ['${API_KEY}', 'n'],
  // a value that is no text cannot hold a placeholder
  count: 5,
  flag: true,
  word: 'n${COUNT}',
};

function tenantHolding(entity: Record<string, unknown>) {
  const tenant = routedTenant({
    'GET /openidm/config/zion': { data: entity },
    'GET /openidm/config/managed': {
      data: { _id: 'managed', objects: [{ name: 'zion_a', key: 'ab"cd' }] },
    },
    'GET /openidm/config?*': { data: { result: [{ _id: 'zion' }] } },
    'PUT *': { data: {} },
  });
  tenant.state.setRealm('alpha');
  tenant.state.setEnvs(VALUES);
  return tenant;
}

describe('the values of the state in an export of IDM configuration', () => {
  it('are named in one config entity, however JSON writes them', async () => {
    const tenant = tenantHolding(ENTITY);

    const exported = await exportConfigEntity({
      entityId: 'zion',
      state: tenant.state,
    });

    expect(exported.idm.zion).toEqual(NAMED);
  });

  it('are named in every config entity of a whole export', async () => {
    const tenant = tenantHolding(ENTITY);

    const exported = await exportConfigEntities({ state: tenant.state });

    expect(exported.idm.zion).toEqual(NAMED);
  });

  it('are named in one part of a config entity that is read', async () => {
    const tenant = tenantHolding(ENTITY);

    expect(
      await readSubConfigEntity({
        entityId: 'managed',
        name: 'zion_a',
        state: tenant.state,
      })
    ).toEqual({ name: 'zion_a', key: '${API_KEY}' });
  });

  it('are filled back by an import as they were', async () => {
    const tenant = tenantHolding(ENTITY);
    const exported = await exportConfigEntity({
      entityId: 'zion',
      state: tenant.state,
    });

    await importConfigEntities({
      importData: exported,
      options: { validate: false },
      state: tenant.state,
    });

    expect(
      tenant.requests().find(({ method }) => method === 'PUT')?.body
    ).toEqual(ENTITY);
  });
});

describe('`substituteEnvParams`', () => {
  const reader = VALUES as any;

  it('names the values of a JSON text as JSON writes them, and `unSubstituteEnvParams` gives the text back', () => {
    const text = JSON.stringify({ a: 'ab"cd', b: VALUES.PEM, n: 5 });

    const named = substituteEnvParams(text, reader);

    expect(named).toBe('{"a":"${API_KEY}","b":"${PEM}","n":${COUNT}}');
    expect(unSubstituteEnvParams(named, reader)).toBe(text);
  });

  it('names the values of a text that is not JSON as they are', () => {
    expect(substituteEnvParams('key = ab"cd and C:\\zion\\neo', reader)).toBe(
      'key = ${API_KEY} and ${PATH_VALUE}'
    );
  });
});
