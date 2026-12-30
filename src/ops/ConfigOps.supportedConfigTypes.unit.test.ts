/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ConfigOps.supportedConfigTypes
 *
 * `frodo.config.getSupportedConfigTypes()`: the list of the configuration types that have a file set, as a caller sees it.
 * The command line builds its commands over all types from this answer, the list and the order, so the answer is pinned
 * here value by value: a type that is added, or a number that moves, is a visible change of this table.
 *
 * Hermetic: nothing is sent to a tenant.
 */
import type { ConfigTypeInfo } from '../index';
import { frodo } from '../lib/FrodoLib';
import { exportsFrom } from '../test/utils/SourceText';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';

type Deployment = ConfigTypeInfo['deployments'][number];

const ALL: Deployment[] = ['cloud', 'forgeops', 'classic'];
const CF: Deployment[] = ['cloud', 'forgeops'];
const C: Deployment[] = ['cloud'];
const F: Deployment[] = ['forgeops'];

type Row = [
  key: string,
  scope: ConfigTypeInfo['scope'],
  isStatic: boolean,
  deployments: Deployment[],
  exportOrder: number,
  importOrder: number,
  needsInput: boolean,
];

// in ascending export order
const ROWS: Row[] = [
  ['access-config', 'global', true, CF, 10, 10, false],
  ['audit', 'global', true, CF, 20, 20, false],
  ['authn', 'realm', true, ALL, 30, 260, false],
  ['authz-policies', 'realm', false, ALL, 40, 1040, false],
  ['cookie-domains', 'global', true, C, 50, 60, false],
  ['cors', 'global', true, ALL, 60, 70, false],
  ['csp', 'global', true, C, 70, 80, false],
  ['custom-nodes', 'global', true, ALL, 80, 90, false],
  ['email-provider', 'global', true, CF, 90, 100, false],
  ['email-templates', 'global', true, CF, 100, 110, false],
  ['endpoints', 'global', true, CF, 110, 120, false],
  ['idm-authentication', 'global', true, F, 115, 125, false],
  ['internal-roles', 'global', false, CF, 120, 1120, false],
  ['journeys', 'realm', true, ALL, 130, 280, false],
  ['kba', 'global', true, CF, 140, 130, false],
  ['locales', 'global', true, CF, 150, 140, false],
  ['managed-objects', 'global', true, CF, 160, 150, false],
  ['org-privileges', 'realm', true, CF, 170, 160, false],
  ['password-policy', 'realm', true, CF, 180, 170, false],
  ['remote-proxies', 'global', true, C, 200, 180, false],
  ['connector-servers', 'global', true, CF, 210, 190, false],
  ['schedules', 'global', true, CF, 220, 200, false],
  ['scripts', 'realm', true, ALL, 230, 250, false],
  ['secrets', 'global', false, C, 240, 1240, false],
  ['secret-mappings', 'realm', true, C, 250, 240, false],
  ['service-objects', 'global', false, CF, 260, 1260, true],
  ['services', 'realm', true, ALL, 270, 270, false],
  ['terms-and-conditions', 'global', true, CF, 280, 210, false],
  ['themes', 'realm', true, CF, 290, 220, false],
  ['ui-config', 'global', true, CF, 300, 230, false],
  ['variables', 'global', false, C, 310, 1310, false],
  ['oauth-cimd-profiles', 'realm', false, ALL, 320, 1320, false],
  ['oauth-issuers', 'realm', false, ALL, 330, 1330, false],
  ['oauth-software-publishers', 'realm', false, ALL, 340, 1340, false],
  ['connector-definitions', 'global', true, CF, 350, 40, false],
  ['agents', 'realm', false, ALL, 360, 1360, false],
  ['oauth-clients', 'realm', false, ALL, 365, 1365, false],
  ['connector-mappings', 'global', true, CF, 370, 50, false],
  ['saml-providers', 'realm', false, ALL, 380, 1380, false],
  ['saml-circles-of-trust', 'realm', false, ALL, 385, 1385, false],
  ['applications', 'realm', false, CF, 390, 1390, false],
  ['aiagents', 'realm', false, ALL, 395, 1395, false],
  ['telemetry', 'global', false, C, 400, 1400, false],
  ['iga-workflows', 'global', false, C, 410, 1410, false],
];

const EXPECTED: ConfigTypeInfo[] = ROWS.map(
  ([
    key,
    scope,
    isStatic,
    deployments,
    exportOrder,
    importOrder,
    needsInput,
  ]) => ({
    key,
    scope,
    isStatic,
    deployments,
    exportOrder,
    importOrder,
    needsInput,
  })
);

describe('frodo.config.getSupportedConfigTypes()', () => {
  test('answers every type of the library with its values, in ascending export order, and no function', () => {
    expect(frodo.config.getSupportedConfigTypes()).toStrictEqual(EXPECTED);
  });

  test('has a type for an entry that the package root exports, so that a caller can name it', () => {
    expect(exportsFrom('index.ts', './ops/ConfigOps').types).toContain(
      'ConfigTypeInfo'
    );
  });

  test('needs no connection: an instance without a host answers the same', () => {
    expect(
      frodo.createInstance({}).config.getSupportedConfigTypes()
    ).toStrictEqual(EXPECTED);
  });

  test('numbers every static type before every other type in the import order', () => {
    const types = frodo.config.getSupportedConfigTypes();
    const importOrders = (isStatic: boolean) =>
      types
        .filter((type) => type.isStatic === isStatic)
        .map((type) => type.importOrder);
    expect(Math.max(...importOrders(true))).toBeLessThan(
      Math.min(...importOrders(false))
    );
  });

  test('gives copies: what a caller changes in an answer changes nothing', () => {
    const [first] = ConfigTypeRegistry;
    const deploymentsOfFirst = [...first.deployments];
    const answer = frodo.config.getSupportedConfigTypes();
    expect(answer[0].deployments).not.toBe(first.deployments);
    answer[0].key = 'changed';
    answer[0].isStatic = false;
    answer[0].exportOrder = 9999;
    answer[0].needsInput = true;
    answer[0].deployments.push('classic');
    answer.reverse();
    answer.length = 1;
    expect(frodo.config.getSupportedConfigTypes()).toStrictEqual(EXPECTED);
    expect(first.key).toBe('access-config');
    expect(first.isStatic).toBe(true);
    expect(first.exportOrder).toBe(10);
    expect(first.needsInput).toBeUndefined();
    expect(first.deployments).toEqual(deploymentsOfFirst);
  });
});
