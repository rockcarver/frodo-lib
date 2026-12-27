/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.envRoundTrip
 *
 * The values of an env file, as the command line reads them (`properties-reader` keeps every backslash as it is written),
 * through an export and an import: one rule, both ways. A value that is the content of a JSON string (`ab\"cd`,
 * `line1\nline2`, `^\\d+$`) is read as escaped; every other value is taken as it is. So what was exported comes back as it
 * was (https://github.com/rockcarver/frodo-lib/issues/1413).
 *
 * Hermetic: a made-up env file in a temporary folder, a tenant that is an axios adapter.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import propertiesReader from 'properties-reader';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  readJsonFile,
  substituteEnvParams,
  unSubstituteEnvParams,
} from '../utils/ExportImportUtils';
import {
  exportConfigEntities,
  exportConfigEntity,
  importConfigEntities,
} from './IdmConfigOps';

/** The env file, line by line, as a person writes it. */
const ENV_FILE = [
  'API_KEY=ab\\"cd',
  'PEM=line1\\nline2',
  'PATTERN=^\\\\d+$',
  'QUOTE=x"y',
  'DIRECTORY=C:\\zion',
  // reads as escaped (`\t` is a tab): a text that holds it as it is written is not replaced
  'SCRATCH=C:\\temp',
  // a value that holds another one
  'LOGIN=Secr3t',
  'PASSPHRASE=Secr3t!Long',
];

/** What the tenant holds. */
const ENTITY = {
  _id: 'zion',
  apiKey: 'ab"cd',
  pem: 'line1\nline2',
  pattern: '^\\d+$',
  quote: 'x"y',
  directory: 'run C:\\zion now',
  scratch: 'C:\\temp',
  login: 'Secr3t',
  passphrase: 'Secr3t!Long',
};

const NAMED = {
  _id: 'zion',
  apiKey: '${API_KEY}',
  pem: '${PEM}',
  pattern: '${PATTERN}',
  quote: '${QUOTE}',
  directory: 'run ${DIRECTORY} now',
  scratch: 'C:\\temp',
  login: '${LOGIN}',
  passphrase: '${PASSPHRASE}',
};

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'frodo-env-'));
});
afterEach(() => {
  restoreAdapter();
  rmSync(folder, { recursive: true, force: true });
});

/** The values of the env file, as the command line puts them into the state. */
function valuesOfEnvFile(lines: string[] = ENV_FILE): Record<string, string> {
  const file = join(folder, 'zion.env');
  writeFileSync(file, `${lines.join('\n')}\n`);
  const values: Record<string, string> = {};
  propertiesReader({ sourceFile: file }).each((key, value) => {
    values[key] = String(value);
  });
  return values;
}

function tenantHolding(entities: Record<string, unknown>[]) {
  const tenant = routedTenant({
    ...Object.fromEntries(
      entities.map((entity) => [
        `GET /openidm/config/${entity._id}`,
        { data: entity },
      ])
    ),
    'GET /openidm/config?*': {
      data: { result: entities.map(({ _id }) => ({ _id })) },
    },
    'PUT *': { data: {} },
  });
  tenant.state.setEnvs(valuesOfEnvFile());
  const warnings: string[] = [];
  tenant.state.setPrintHandler((message: string, type?: string) => {
    if (type === 'warn') warnings.push(message);
  });
  return { tenant, warnings };
}

describe('an export and an import with the values of an env file', () => {
  it('keeps the backslashes of the file, so the values are as they are written', () => {
    expect(valuesOfEnvFile()).toMatchObject({
      API_KEY: 'ab\\"cd',
      PEM: 'line1\\nline2',
      PATTERN: '^\\\\d+$',
      SCRATCH: 'C:\\temp',
    });
  });

  it('gives back what the tenant holds, and names in the export every value that it can', async () => {
    const { tenant } = tenantHolding([ENTITY]);

    const exported = await exportConfigEntity({
      entityId: 'zion',
      state: tenant.state,
    });
    await importConfigEntities({
      importData: exported,
      options: { validate: false },
      state: tenant.state,
    });

    expect(exported.idm.zion).toEqual(NAMED);
    expect(
      tenant.requests().find(({ method }) => method === 'PUT')?.body
    ).toEqual(ENTITY);
  });

  it('says once, by the name of the variable and without the value, that a text that holds it as written stays', async () => {
    const { tenant, warnings } = tenantHolding([
      ENTITY,
      { _id: 'matrix', scratch: 'C:\\temp' },
    ]);

    await exportConfigEntities({ state: tenant.state });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('SCRATCH');
    expect(warnings[0]).not.toContain('temp');
  });

  it('says nothing where no text holds such a value', async () => {
    const { tenant, warnings } = tenantHolding([
      { _id: 'zion', apiKey: 'ab"cd' },
    ]);

    await exportConfigEntity({ entityId: 'zion', state: tenant.state });

    expect(warnings).toEqual([]);
  });

  it('gives the text back through `substituteEnvParams` and `unSubstituteEnvParams`', () => {
    const values = valuesOfEnvFile() as any;
    const text = JSON.stringify(ENTITY);

    const named = substituteEnvParams(text, values);

    expect(JSON.parse(named)).toEqual(NAMED);
    expect(JSON.parse(unSubstituteEnvParams(named, values))).toEqual(ENTITY);
  });

  it('gives the data back through `readJsonFile` of the exported object', () => {
    const { tenant } = tenantHolding([ENTITY]);
    const filePath = join(folder, 'zion.idm.json');
    writeFileSync(filePath, JSON.stringify(NAMED));

    expect(readJsonFile({ filePath, state: tenant.state })).toEqual(ENTITY);
  });

  it('cannot add a member with a value that is read as escaped', () => {
    const { tenant } = tenantHolding([ENTITY]);
    tenant.state.setEnvs(
      valuesOfEnvFile(['SNEAK=x\\", \\"admin\\": \\"true']),
      true
    );
    const filePath = join(folder, 'sneak.json');
    writeFileSync(filePath, '{"a": "${SNEAK}"}');

    expect(readJsonFile({ filePath, state: tenant.state })).toEqual({
      a: 'x", "admin": "true',
    });
  });

  it.each([
    ['the shorter one first', ['LOGIN=Secr3t', 'PASSPHRASE=Secr3t!Long']],
    ['the longer one first', ['PASSPHRASE=Secr3t!Long', 'LOGIN=Secr3t']],
  ])(
    'names a value that holds another one as a whole, with %s in the file',
    (_order, lines) => {
      expect(
        substituteEnvParams(
          '{"a":"Secr3t!Long","b":"Secr3t"}',
          valuesOfEnvFile(lines) as any
        )
      ).toBe('{"a":"${PASSPHRASE}","b":"${LOGIN}"}');
    }
  );
});
