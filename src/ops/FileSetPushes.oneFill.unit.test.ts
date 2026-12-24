/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.oneFill
 *
 * A push of a file set fills placeholders once, where a file is read, also for the types whose objects go through the import
 * of an IDM config entity (https://github.com/rockcarver/frodo-lib/issues/1439): an escaped placeholder of a file, a value that
 * itself holds a placeholder and what the tenant already holds are sent as that text.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  newState,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { goldenFilesOf, pushOfGolden } from '../test/utils/GoldenPushKit';
import { importConfigEntities, pushEndpointsConfig } from './IdmConfigOps';
import { fillNamesHeld } from './internal/FileSetEngine';
import { pushManagedObjectsConfig } from './ManagedObjectSchemaOps';

afterEach(restoreAdapter);

/**
 * The values of the state. The one that holds a placeholder is set first: a fill that reads the names one after the other
 * would read its value again for the name that comes later.
 */
const NAMES = {
  ZZ_HOLDS: 'holds ${ZZ_NAME} inside',
  ZZ_NAME: 'zz-filled-name',
};

/** A script or text file with a value that holds a placeholder, a `${...}` of its own, an escaped one and a held name. */
const TEXT = 'zz ${ZZ_HOLDS} ${own} \\${ZZ_NAME} ${ZZ_NAME}\n';

/** What a push sends for `TEXT`: each held name is filled once, and nothing else is touched. */
const TEXT_SENT =
  'zz holds ${ZZ_NAME} inside ${own} \\${ZZ_NAME} zz-filled-name\n';

/** Every object and every text of a value, at any depth. */
function everyValueOf(value: unknown): unknown[] {
  if (value === null || typeof value !== 'object') return [value];
  return [value, ...Object.values(value).flatMap(everyValueOf)];
}

/** An error and every error below it. */
function errorsOf(error: unknown): {
  code?: string;
  message: string;
}[] {
  return chainOf(error) as { code?: string; message: string }[];
}

/** Every type whose push imports an IDM config entity: a file of it, and the object of the file that is sent. */
const JSON_ROWS: [type: string, path: string, at: string[]][] = [
  ['access-config', 'access-config/access.json', []],
  ['audit', 'audit/audit.json', []],
  [
    'connector-servers',
    'sync/rcs/provisioner.openicf.connectorinfoprovider.json',
    [],
  ],
  ['cors', 'cors/cors-config.json', ['idmCorsConfig']],
  ['email-provider', 'email-provider/external.email.json', []],
  ['endpoints', 'endpoints/javascript/javascript.json', []],
  ['kba', 'kba/selfservice.kba.json', []],
  ['locales', 'locales/fr.json', []],
  ['managed-objects', 'managed-objects/alpha_user/alpha_user.json', []],
  ['org-privileges', 'org-privileges/alphaOrgPrivileges.json', []],
  [
    'password-policy',
    'realms/alpha/password-policy/alpha_user-password-policy.json',
    [],
  ],
  ['schedules', 'schedules/Javascript/Javascript.json', []],
  [
    'terms-and-conditions',
    'terms-conditions/terms-conditions.json',
    ['uiConfig'],
  ],
  ['ui-config', 'ui/ui-configuration.json', []],
];

describe('a push that imports an IDM config entity fills a JSON file once', () => {
  it.each(JSON_ROWS)(
    '%s: an escaped placeholder and a value that holds one arrive unchanged, in a value and in the name of a member',
    async (type, path, at) => {
      const { files, env } = goldenFilesOf(type);
      const data = JSON.parse(files[path]);
      const target = at.reduce((holder, key) => holder[key], data);
      // one backslash in the text: the file holds the escaped `\\${`, as a pull writes it
      target.zzLiteral = '\\${ZZ_NAME}';
      target.zzValue = '${ZZ_HOLDS}';
      target['zz\\${ZZ_NAME}'] = 'zzMember';

      const { errors, writes } = await pushOfGolden(
        type,
        { ...files, [path]: JSON.stringify(data, null, 2) },
        { ...NAMES, ...env }
      );

      expect(errors).toEqual([]);
      const sent = everyValueOf(writes.map(({ body }) => body)).filter(
        (value) => typeof value === 'object' && value && 'zzValue' in value
      );
      // more than one write can carry it: the managed objects are written one type at a time into one configuration
      expect(sent.length).toBeGreaterThan(0);
      for (const each of sent) {
        expect(each).toMatchObject({
          zzLiteral: '${ZZ_NAME}',
          zzValue: 'holds ${ZZ_NAME} inside',
          'zz${ZZ_NAME}': 'zzMember',
        });
      }
      expect(JSON.stringify(writes)).not.toContain('zz-filled-name');
    }
  );
});

describe('a push that imports an IDM config entity fills a script or text file once', () => {
  it.each([
    ['endpoints', 'endpoints/javascript/javascript.js'],
    ['schedules', 'schedules/Javascript/Javascript.js'],
    ['managed-objects', 'managed-objects/alpha_user/alpha_user.onCreate.js'],
    ['terms-and-conditions', 'terms-conditions/0.1/en.html'],
  ])(
    '%s: a held name is filled, and what its value holds, any other `${...}` and an escaped one arrive unchanged',
    async (type, path) => {
      const { files, env } = goldenFilesOf(type);

      const { errors, writes } = await pushOfGolden(
        type,
        { ...files, [path]: TEXT },
        { ...NAMES, ...env }
      );

      expect(errors).toEqual([]);
      const sent = everyValueOf(writes.map(({ body }) => body)).filter(
        (value) => typeof value === 'string' && value.startsWith('zz ')
      );
      expect([...new Set(sent)]).toEqual([TEXT_SENT]);
    }
  );
});

describe('the names that are filled in a script or text file', () => {
  const stateWith = (values: Record<string, string>) => {
    const state = newState();
    for (const [name, value] of Object.entries(values)) {
      state.setEnv(name, value);
    }
    return state;
  };

  it('are filled behind no backslash and behind an even number of them, and not behind an odd number', () => {
    const state = stateWith({ ZZ_NAME: 'value' });

    expect(
      fillNamesHeld(
        '${ZZ_NAME} \\${ZZ_NAME} \\\\${ZZ_NAME} \\\\\\${ZZ_NAME}',
        state
      )
    ).toBe('value \\${ZZ_NAME} \\\\value \\\\\\${ZZ_NAME}');
  });

  it('are the longest that fit, where a name holds a `}` and another name is its start', () => {
    // the shorter name is set first, so that it is not the order of the state that decides
    const state = stateWith({ ZZ_A: 'short', 'ZZ_A}b': 'long' });

    expect(fillNamesHeld('${ZZ_A}b} ${ZZ_A}', state)).toBe('long short');
  });

  it('are filled before the check of the ESVs: a name that one builds is refused like any other, and never shown', async () => {
    const page = { result: [], resultCount: 0, pagedResultsCookie: null };
    const tenant = routedTenant(
      {
        'GET /environment/variables': { data: page },
        'GET /environment/secrets': { data: page },
        'PUT *': { data: {} },
      },
      { scope: SCOPE_WITH_ESV_READ }
    );
    tenant.state.setEnv('ZZ_PART', 'zz-part');

    const [outcome] = await pushEndpointsConfig({
      reader: readerOf({
        'endpoints/zion/zion.json': JSON.stringify({
          _id: 'endpoint/zion',
          file: 'zion.js',
        }),
        'endpoints/zion/zion.js': 'x = "&{esv.${ZZ_PART}}";',
      }),
      state: tenant.state,
    });

    const chain = errorsOf(outcome.error);
    expect(chain.map(({ code }) => code)).toContain(
      'ESV_PLACEHOLDER_UNRESOLVED'
    );
    expect(chain.map(({ message }) => message).join('\n')).not.toMatch(
      /zz.part/i
    );
    expect(tenant.requests().map(({ method }) => method)).not.toContain('PUT');
  });
});

describe('the push of the managed objects', () => {
  const FOLDER = 'managed-objects/zion_a';
  const files = {
    [`${FOLDER}/zion_a.json`]: JSON.stringify({
      name: 'zion_a',
      zzLiteral: '\\${ZZ_NAME}',
      zzValue: '${ZZ_HOLDS}',
      onCreate: { type: 'text/javascript', file: 'zion_a.onCreate.js' },
    }),
    [`${FOLDER}/zion_a.onCreate.js`]: TEXT,
  };
  const pushed = {
    name: 'zion_a',
    zzLiteral: '${ZZ_NAME}',
    zzValue: 'holds ${ZZ_NAME} inside',
    onCreate: { type: 'text/javascript', source: TEXT_SENT },
  };
  const tenantHolding = (objects: unknown[], env: Record<string, string>) => {
    const tenant = routedTenant({
      'GET /openidm/config/managed': { data: { _id: 'managed', objects } },
      'PUT *': { data: {} },
    });
    tenant.state.setEnvs(env);
    return tenant;
  };
  const written = (tenant: ReturnType<typeof tenantHolding>) =>
    tenant.requests().find(({ method }) => method === 'PUT')?.body as {
      objects: Record<string, unknown>[];
    };

  it('fills once with `replaceAll` too', async () => {
    const tenant = tenantHolding([], NAMES);

    const outcomes = await pushManagedObjectsConfig({
      reader: readerOf(files),
      replaceAll: true,
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'zion_a' }]);
    expect(written(tenant).objects).toEqual([pushed]);
  });

  it('writes back what the tenant holds as it was read, when it merges a type into it', async () => {
    // literal placeholders of the tenant, and bare values that are also values of the state
    // (https://github.com/rockcarver/frodo-lib/issues/1440)
    const held = {
      name: 'zion_held',
      zzLiteral: '${ZZ_NAME}',
      zzEscaped: '\\${ZZ_NAME}',
      zzValue: 'holds ${ZZ_HOLDS}',
      flag: true,
      count: 5,
      word: 'common',
    };
    const tenant = tenantHolding([held], {
      ...NAMES,
      ZZ_FLAG: 'true',
      ZZ_COUNT: '5',
      ZZ_WORD: 'common',
    });

    const outcomes = await pushManagedObjectsConfig({
      reader: readerOf(files),
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: 'zion_a' }]);
    expect(written(tenant).objects).toEqual([held, pushed]);
  });
});

describe('the import that a caller hands an object to', () => {
  // not a push: nothing read the object for its placeholders before, so this import is their one fill, as before
  it('still fills the `${KEY}` of the object', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    tenant.state.setEnv('ZZ_NAME', 'zz-filled-name');

    await importConfigEntities({
      importData: { idm: { audit: { _id: 'audit', note: '${ZZ_NAME}' } } },
      options: { validate: false },
      state: tenant.state,
    });

    expect(tenant.requests()[0].body).toMatchObject({ note: 'zz-filled-name' });
  });
});
