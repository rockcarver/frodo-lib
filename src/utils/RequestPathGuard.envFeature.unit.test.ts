/**
 * Run tests
 *
 *        npm run test:only RequestPathGuard.envFeature
 *
 * The row `env-feature` of the table of routes: the id of a feature of the environment is one name. The list route is the
 * route itself, one name is the feature, and anything deeper or empty leaves the route. The IDM feature route has no row (its
 * ids hold slashes), and the list of the environment is not read as a deeper path of another route. Unit test: no recordings,
 * no tenant, no network.
 */
import {
  checkRequestPath,
  REQUEST_PATH_ROWS,
  type RequestPathRow,
} from './RequestPathGuard';

const HOST = 'https://openam-matrix.example.com';
const ENV = `${HOST}/environment/feature`;
const ruleOf = (url: string) => checkRequestPath(url);

describe('the row env-feature', () => {
  const row = REQUEST_PATH_ROWS.find(
    (candidate) => candidate.id === 'env-feature'
  ) as RequestPathRow;

  test('1: the row is in the table, with a maximum depth of one name and no empty name', () => {
    expect(row).toBeDefined();
    expect(row.match).toEqual(['environment', 'feature']);
    expect(row.tail).toEqual({ max: 1, noEmpty: true });
    expect(row.why).toBe(
      'the path of a feature of the environment has more than one name or an empty name'
    );
  });

  test.each([
    ['the list', ENV],
    ['the list with a query', `${ENV}?_queryFilter=true`],
    ['one name', `${ENV}/remote-mcp`],
    ['one name with an action', `${ENV}/remote-mcp?_action=install`],
    [
      'one name with an uninstall',
      `${ENV}/iga-access-analytics?_action=uninstall`,
    ],
    ['a name with digits', `${ENV}/tls13`],
  ])('2: %s is on the route', (_label, url) => {
    expect(ruleOf(url)).toBeNull();
  });

  test.each([
    ['two names', `${ENV}/remote-mcp/x`],
    ['two names with an action', `${ENV}/remote-mcp/x?_action=install`],
    ['an empty name before a name', `${ENV}//remote-mcp`],
    ['an empty name', `${ENV}//`],
  ])('3: %s leaves the route and names the row', (_label, url) => {
    const verdict = ruleOf(url);
    expect(verdict).not.toBeNull();
    expect(verdict?.row).toBe('env-feature');
  });

  test('4: a trailing slash is an empty name and is refused with the row', () => {
    expect(ruleOf(`${ENV}/remote-mcp/`)?.row).toBe('env-feature');
  });

  test.each([
    ['the parent folder', `${ENV}/..`, 'dot-segment'],
    ['the parent folder, escaped', `${ENV}/%2e%2e`, 'dot-segment'],
    ['a name and the parent folder', `${ENV}/remote-mcp/..`, 'dot-segment'],
    ['an escaped slash', `${ENV}/remote-mcp%2Fx`, 'encoded-slash'],
    ['a backslash', `${ENV}/remote-mcp%5Cx`, 'backslash'],
  ])('5: %s is refused by the rule of every route', (_label, url, rule) => {
    expect(ruleOf(url)?.rule).toBe(rule);
  });

  test('6: the IDM feature route has no row: its ids hold slashes, up to four names', () => {
    const idm = `${HOST}/openidm/feature`;
    expect(ruleOf(`${idm}/aiagent`)).toBeNull();
    expect(ruleOf(`${idm}/audit/activity/watchedFields/wildcard`)).toBeNull();
    expect(
      REQUEST_PATH_ROWS.filter((candidate) =>
        candidate.match.includes('feature')
      ).map((candidate) => candidate.id)
    ).toEqual(['env-feature']);
  });

  test('7: another route under environment is not limited by this row', () => {
    expect(ruleOf(`${HOST}/environment/aiagent?_action=enable`)).toBeNull();
    expect(ruleOf(`${HOST}/environment/certificates/a/b`)).toBeNull();
  });
});
