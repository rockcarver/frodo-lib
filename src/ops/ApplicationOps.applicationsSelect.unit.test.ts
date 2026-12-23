/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ApplicationOps.applicationsSelect
 *
 * The pull of one application (`pullApplicationsConfig(realm?, select?)`): the application is read by its id or found by its
 * name, the list of the applications is not read, the set owns the folder of that application only, and a selection that is
 * refused sends no request.
 *
 * Hermetic: made-up applications of the sample data, a tenant that is an axios adapter; no tenant, no recording.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { routedTenant, type Route } from '../test/utils/AgentFamilyKit';
import {
  APPLICATION,
  APPLICATION_BY_NAME,
  APPLICATIONS,
  APPLICATIONS_GOLDEN,
  CLIENT,
  readRoutes,
  sampleInput,
} from '../test/utils/ApplicationFileSetKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import { pullApplicationsConfig } from './ApplicationOps';
import { type ObjectSelector, type PullResult } from './OpsTypes';

const ALPHA = 'realms/alpha/applications';
const PORTAL = '11111111-1111-4111-8111-111111111111';

afterEach(restoreAdapter);
afterEach(() => {
  delete (Object.prototype as Record<string, unknown>).select;
});

const failures = (result: PullResult) =>
  result.findings.filter(({ kind }) => kind !== 'notice');

const tenantWith = (more: Record<string, Route | undefined> = {}) =>
  routedTenant({ ...readRoutes(), ...more });

const paths = (result: PullResult) =>
  result.fileSet.files.map(({ path }) => path);

const lines = (seen: string[]) => seen.map((line) => line.replace(/\?.*/, ''));

const listRead = (seen: string[], realm: string) =>
  seen.filter((line) => line.startsWith(APPLICATIONS(realm).slice(0, -1)));

describe('a pull of one application by its id', () => {
  it('reads the application once and not the list, and gives its files with the files that it shares', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { id: PORTAL },
      state: tenant.state,
    });

    expect(listRead(tenant.seen(), 'alpha')).toEqual([]);
    expect(
      lines(tenant.seen()).filter(
        (line) => line === `GET /openidm/managed/alpha_application/${PORTAL}`
      )
    ).toHaveLength(1);
    expect(failures(result)).toEqual([]);
    expect(paths(result)).toEqual([
      `${ALPHA}/Zion Portal/application.json`,
      `${ALPHA}/Zion Portal/oauth2-client.json`,
      'realms/alpha/scripts/scripts-config/a1000000-0000-4000-8000-000000000001.json',
      'realms/alpha/scripts/scripts-content/OAUTH2_VALIDATE_SCOPE/Zion Scope Check.js',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion Portal`]);
    for (const { path, content } of result.fileSet.files) {
      expect(content).toBe(
        readFileSync(join(APPLICATIONS_GOLDEN, 'files', path), 'utf8')
      );
    }
  });

  it('tells of each realm that has no application with the id', async () => {
    const tenant = tenantWith({
      [APPLICATION('alpha', 'missing')]: { status: 404 },
      [APPLICATION('bravo', 'missing')]: { status: 404 },
    });

    const result = await pullApplicationsConfig({
      select: { id: 'missing' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/missing',
        message: 'the realm has no object with this id',
      },
      {
        kind: 'unreadable',
        id: 'bravo/missing',
        message: 'the realm has no object with this id',
      },
    ]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it('tells of an application that cannot be read', async () => {
    const tenant = tenantWith({
      [APPLICATION('alpha', PORTAL)]: { status: 500 },
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { id: PORTAL },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: `alpha/${PORTAL}`,
        message: 'the application could not be read from the tenant (HTTP 500)',
      },
    ]);
  });

  it('sends no request for an id that is not one name', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      select: { id: '../x' },
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toMatchObject([{ kind: 'refused' }]);
  });
});

describe('a pull of one application by its name', () => {
  it('asks for the name, and reads what it names', async () => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion HR' },
      state: tenant.state,
    });

    expect(listRead(tenant.seen(), 'alpha')).toEqual([]);
    expect(failures(result)).toEqual([]);
    expect(paths(result).map((path) => path.split('/')[3])).toEqual(
      Array(6).fill('Zion HR')
    );
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion HR`]);
  });

  it('keeps only an application whose name is the name, character for character', async () => {
    const [, , hr] = sampleInput().applications.alpha as any[];
    const tenant = tenantWith({
      [APPLICATION_BY_NAME('alpha')]: {
        data: { result: [{ ...hr.record, name: 'zion hr' }] },
      },
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion HR' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        name: 'Zion HR',
        message: 'the realm has no object with this name (in the realm alpha)',
      },
    ]);
    expect(result.fileSet.files).toEqual([]);
  });

  it('tells of a name that more than one application has', async () => {
    const [, , hr] = sampleInput().applications.alpha as any[];
    const tenant = tenantWith({
      [APPLICATION_BY_NAME('alpha')]: {
        data: { result: [hr.record, { ...hr.record, _id: 'second' }] },
      },
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion HR' },
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        name: 'Zion HR',
        message: 'more than one application of the realm alpha has this name',
      },
    ]);
  });

  it('writes a name that holds a quote into the filter as text', async () => {
    const tenant = tenantWith();

    await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: "a' or true or name eq 'b" },
      state: tenant.state,
    });

    expect(decodeURIComponent(tenant.seen()[0])).toContain(
      "name eq 'a\\' or true or name eq \\'b'"
    );
  });
});

describe('the findings of a selection', () => {
  it('say the name of the application that they are about, and a full pull says none', async () => {
    const tenant = tenantWith({
      [CLIENT('alpha', 'zion-portal')]: { status: 500 },
    });

    const selected = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion Portal' },
      state: tenant.state,
    });
    const all = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(selected.findings.length).toBeGreaterThan(0);
    expect(selected.findings.map(({ name }) => name)).toEqual(
      selected.findings.map(() => 'Zion Portal')
    );
    expect(all.findings.some((finding) => 'name' in finding)).toBe(false);
  });
});

describe('a selection that the pull does not take', () => {
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const withGetter = () =>
    Object.defineProperty({} as Record<string, unknown>, 'id', {
      enumerable: true,
      get: () => 'x',
    });

  it.each([
    ['holds nothing', {}],
    ['holds an id and a name', { id: 'a', name: 'b' }],
    ['holds prefixes', { prefixes: ['a'] }],
    ['holds another member', { ids: ['a'] }],
    ['holds an empty id', { id: '' }],
    ['is a text', 'Zion'],
    ['is a revoked proxy', revoked()],
    ['has a getter', withGetter()],
  ])('is refused without a request: it %s', async (_what, select) => {
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      select: select as ObjectSelector,
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toMatchObject([{ kind: 'refused' }]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it('is not taken from the prototype chain of the options', async () => {
    (Object.prototype as Record<string, unknown>).select = { name: 'nothing' };
    const tenant = tenantWith();

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(listRead(tenant.seen(), 'alpha')).toHaveLength(1);
    expect(paths(result)).toContain(`${ALPHA}/Zion HR/application.json`);
  });
});
