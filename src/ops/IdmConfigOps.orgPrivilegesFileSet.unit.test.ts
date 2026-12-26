/**
 * Run tests
 *
 *        npm run test:only -- src/ops/IdmConfigOps.orgPrivilegesFileSet
 *
 * The organization privileges as a file set (`pullOrgPrivilegesConfig`, `pushOrgPrivilegesConfig`, `splitOrgPrivilegesConfig`
 * and `mergeOrgPrivilegesConfig` in `src/ops/IdmConfigOps.ts`): the config entities `privilegeAssignments` (global) and
 * `<realm>OrgPrivileges` (`privileges` for the root realm of a deployment that is not Cloud), one file for each in the folder
 * `org-privileges`. What is about this type: the requests that the command line made for these entities before the move (the list
 * of realms, then each entity by its id, then one `PUT` for each file), the rule that the files of the realms keep `_rev` and the
 * file of the assignments does not, a realm without an entity (a notice, or a failure when the realm was asked for), the ids
 * that a push accepts (the three shapes, so that it cannot write another config entity of the tenant), and the texts that hold
 * `${`.
 *
 * Hermetic: made-up entities, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FrodoLib } from '../lib/FrodoLib';
import Constants from '../shared/Constants';
import {
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  everythingOf,
  newState,
  reachableTextOf,
  readerOf,
  restoreAdapter,
  ROUND_TRIP_TEXTS,
} from '../test/utils/FileSetTestKit';
import { saveJsonToFile } from '../utils/ExportImportUtils';
import { FrodoError } from './FrodoError';
import {
  mergeOrgPrivilegesConfig,
  orgPrivilegesConfigType,
  pullOrgPrivilegesConfig,
  pushOrgPrivilegesConfig,
  splitOrgPrivilegesConfig,
} from './IdmConfigOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'org-privileges'
);
const ENTITIES: Record<string, unknown>[] = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
const entityOf = (id: string) =>
  ENTITIES.find((entity) => entity._id === id) as Record<string, unknown>;

const GET = (id: string) => `GET /openidm/config/${id}`;
const PUT = (id: string) => `PUT /openidm/config/${id}`;
const FOLDER = 'org-privileges';
const file = (id: string, more: Record<string, unknown> = {}) =>
  `${JSON.stringify({ _id: id, ...more })}\n`;

/** The routes of a tenant that holds the golden entities, with the realms `/`, `alpha` and `bravo`. */
const goldenRoutes = () => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [GET('privilegeAssignments')]: { data: entityOf('privilegeAssignments') },
  [GET('alphaOrgPrivileges')]: { data: entityOf('alphaOrgPrivileges') },
  [GET('bravoOrgPrivileges')]: { data: entityOf('bravoOrgPrivileges') },
});

describe('the descriptor', () => {
  it('lists the organization privileges with the fields that their owner gave them: Cloud and ForgeOps, a realm each, static, the 17th of the pull and the 16th of the static list', () => {
    expect(orgPrivilegesConfigType).toEqual({
      key: 'org-privileges',
      scope: 'realm',
      isStatic: true,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 170,
      importOrder: 160,
      pull: pullOrgPrivilegesConfig,
      push: pushOrgPrivilegesConfig,
      secrets: 'pending',
    });
  });
});

describe('the split', () => {
  it('gives the golden folder byte for byte: one file for each entity, the folder owned, `${` escaped', () => {
    const result = splitOrgPrivilegesConfig(ENTITIES);

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('keeps `_rev` in the file of a realm and never writes it in the file of the privilege assignments', () => {
    const result = splitOrgPrivilegesConfig([
      { _id: 'privilegeAssignments', _rev: '7', privilegeAssignments: [] },
      { _id: 'alphaOrgPrivileges', _rev: '8', privileges: [] },
      { _id: 'privileges', _rev: '9', privileges: [] },
    ]);

    const byPath = Object.fromEntries(
      result.fileSet.files.map((f) => [f.path, JSON.parse(f.content)])
    );
    expect(byPath['org-privileges/privilegeAssignments.json']).toEqual({
      _id: 'privilegeAssignments',
      privilegeAssignments: [],
    });
    expect(byPath['org-privileges/alphaOrgPrivileges.json']._rev).toBe('8');
    expect(byPath['org-privileges/privileges.json']._rev).toBe('9');
  });

  it('writes the same file for the recorded answer (which has no `_rev`) as for one that has it', () => {
    const recorded = entityOf('alphaOrgPrivileges');

    const without = splitOrgPrivilegesConfig([recorded]);
    const withRev = splitOrgPrivilegesConfig([
      { ...recorded, _rev: undefined },
    ]);

    expect(without.fileSet.files[0].content).not.toContain('_rev');
    expect(withRev.fileSet.files).toEqual(without.fileSet.files);
  });

  it('leaves out the modified properties at every depth', () => {
    const result = splitOrgPrivilegesConfig([
      {
        _id: 'alphaOrgPrivileges',
        lastChanged: { date: 'yesterday' },
        privileges: [{ name: 'x', modifiedDate: 'today', createdBy: 'a' }],
      },
    ]);

    expect(JSON.parse(result.fileSet.files[0].content)).toEqual({
      _id: 'alphaOrgPrivileges',
      privileges: [{ name: 'x' }],
    });
  });

  it('owns the folder also when there is no entity, and for entries that all become findings', () => {
    expect(splitOrgPrivilegesConfig([])).toEqual({
      fileSet: { files: [], ownedFolders: [FOLDER] },
      findings: [],
    });
    expect(splitOrgPrivilegesConfig([null]).fileSet.ownedFolders).toEqual([
      FOLDER,
    ]);
  });

  it('writes no file for an entry whose id is not an organization privileges id, and says so with a notice that does not hold more than the id', () => {
    const result = splitOrgPrivilegesConfig([
      { _id: 'managed' },
      { _id: 'OrgPrivileges' },
      { _id: 'privilegeAssignments' },
      { _id: 'alphaOrgPrivileges' },
    ]);

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/alphaOrgPrivileges.json`,
      `${FOLDER}/privilegeAssignments.json`,
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['not-of-type', 'OrgPrivileges'],
      ['not-of-type', 'managed'],
    ]);
  });

  it('writes nothing for an id that is not one name, or holds `${`, and the finding does not show what follows the check', () => {
    const result = splitOrgPrivilegesConfig([
      { _id: '../xOrgPrivileges' },
      { _id: 'a/bOrgPrivileges' },
      { _id: '${REALM}OrgPrivileges' },
      { _id: 'alphaOrgPrivileges' },
    ]);

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/alphaOrgPrivileges.json`,
    ]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'refused',
      'refused',
      'refused',
    ]);
    for (const finding of result.findings) {
      expect(finding.message).not.toContain('REALM');
    }
  });

  it('reports two ids that have one file name on a file system that ignores case: the id that sorts first keeps it', () => {
    const result = splitOrgPrivilegesConfig([
      { _id: 'alphaOrgPrivileges' },
      { _id: 'AlphaOrgPrivileges' },
    ]);

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/AlphaOrgPrivileges.json`,
    ]);
    expect(result.findings).toEqual([
      {
        kind: 'collision',
        id: 'alphaOrgPrivileges',
        firstId: 'AlphaOrgPrivileges',
        message: 'another object has the same file name',
      },
    ]);
  });

  it('reports an entry that is not an object that holds an id as unreadable', () => {
    const result = splitOrgPrivilegesConfig(['text', {}, null, [1]]);

    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'unreadable',
      'unreadable',
      'unreadable',
      'unreadable',
    ]);
  });
});

describe('against the file that the command line writes', () => {
  it('gives the bytes of `saveJsonToFile` with `_rev` kept for a realm and left out for the privilege assignments, no envelope, for an entity that has no `${`', () => {
    let compared = 0;
    for (const entity of ENTITIES) {
      // the recorded answers hold no `_rev`: give each entity one, so that the rule is what the bytes show
      const given = JSON.parse(
        JSON.stringify({ ...entity, _rev: '3' }).replace(/\$\{([^}]*)\}/g, '$1')
      );
      const folder = mkdtempSync(join(tmpdir(), 'org-privileges-'));
      try {
        const target = join(folder, 'x.json');
        saveJsonToFile({
          data: given,
          filename: target,
          includeMeta: false,
          keepRev: entity._id !== 'privilegeAssignments',
          state: newState(),
        });

        const [file] = splitOrgPrivilegesConfig([given]).fileSet.files;

        expect(file.content).toBe(readFileSync(target, 'utf8'));
        compared += 1;
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
    expect(compared).toBe(3);
  });
});

describe('the pull', () => {
  it('reads the list of realms, then the privilege assignments, then the entity of each realm in the order of the list except the root realm, and gives the golden folder', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('privilegeAssignments'),
      GET('alphaOrgPrivileges'),
      GET('bravoOrgPrivileges'),
    ]);
    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
    expect(result.findings).toEqual([]);
  });

  it('reads the entity `privileges` of the root realm of a deployment that is not Cloud, in the order of the list', async () => {
    const tenant = routedTenant(
      {
        ...goldenRoutes(),
        [GET('privileges')]: { data: { _id: 'privileges', privileges: [] } },
      },
      { deployment: 'forgeops' }
    );

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('privilegeAssignments'),
      GET('privileges'),
      GET('alphaOrgPrivileges'),
      GET('bravoOrgPrivileges'),
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/alphaOrgPrivileges.json`,
      `${FOLDER}/bravoOrgPrivileges.json`,
      `${FOLDER}/privilegeAssignments.json`,
      `${FOLDER}/privileges.json`,
    ]);
  });

  it('reads one realm without reading the list of realms: its entity and the privilege assignments, and owns no folder', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullOrgPrivilegesConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      GET('privilegeAssignments'),
      GET('bravoOrgPrivileges'),
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/bravoOrgPrivileges.json`,
      `${FOLDER}/privilegeAssignments.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('answers the root realm of a Cloud deployment with a notice and sends no request', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullOrgPrivilegesConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['notice', 'root'],
    ]);
  });

  it('takes a realm that has no entity (404) for a notice when no realm was asked for, and writes the other files', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('bravoOrgPrivileges')]: { status: 404, data: { code: 404 } },
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/alphaOrgPrivileges.json`,
      `${FOLDER}/privilegeAssignments.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
    expect(result.findings).toEqual([
      {
        kind: 'notice',
        id: 'bravoOrgPrivileges',
        message: 'it does not exist',
      },
    ]);
  });

  it('takes a realm that has no entity (404) for a failure when the realm was asked for: what was asked for has to exist', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('bravoOrgPrivileges')]: { status: 404, data: { code: 404 } },
    });

    const result = await pullOrgPrivilegesConfig({
      realm: 'bravo',
      state: tenant.state,
    });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'bravoOrgPrivileges',
        message: 'it could not be read (HTTP 404)',
      },
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/privilegeAssignments.json`,
    ]);
  });

  it('takes missing privilege assignments for a failure whether or not a realm was asked for', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('privilegeAssignments')]: { status: 404, data: { code: 404 } },
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'privilegeAssignments',
        message: 'it could not be read (HTTP 404)',
      },
    ]);
    expect(result.fileSet.files).toHaveLength(2);
  });

  it('turns the failure of one entity into one finding that names it with the status, and pulls the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('alphaOrgPrivileges')]: { status: 500, data: { message: 'boom' } },
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/bravoOrgPrivileges.json`,
      `${FOLDER}/privilegeAssignments.json`,
    ]);
    // the set lacks the file of the entity that could not be read, so it must not own the folder: a caller that cleans an owned
    // folder would remove the file that it holds
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'alphaOrgPrivileges',
        message: 'it could not be read (HTTP 500)',
      },
    ]);
  });

  it('owns no folder when the privilege assignments could not be read either', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('privilegeAssignments')]: { status: 500, data: { message: 'boom' } },
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/alphaOrgPrivileges.json`,
      `${FOLDER}/bravoOrgPrivileges.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  describe('an answer of HTTP 200 that is not the entity that was asked for', () => {
    /** What a consumer that cleans owned folders removes: every file below an owned folder that the set does not hold. */
    const removedByCleaning = (
      fileSet: { files: { path: string }[]; ownedFolders: string[] },
      existing: string[]
    ): string[] =>
      existing.filter(
        (path) =>
          fileSet.ownedFolders.some((folder) =>
            path.startsWith(`${folder}/`)
          ) && !fileSet.files.some((file) => file.path === path)
      );
    const EXISTING = [
      `${FOLDER}/alphaOrgPrivileges.json`,
      `${FOLDER}/bravoOrgPrivileges.json`,
      `${FOLDER}/privilegeAssignments.json`,
    ];

    it.each([
      ['an empty object', {}],
      ['a list', []],
      ['a text', 'oops'],
      ['nothing (null)', null],
      ['an _id that is a number', { _id: 5 }],
      ['an _id that is empty', { _id: '' }],
    ])(
      'owns no folder for %s: the file of the entity is not in the set, and a consumer that cleans owned folders must not remove it',
      async (_name, answer) => {
        const tenant = routedTenant({
          ...goldenRoutes(),
          [GET('alphaOrgPrivileges')]: { data: answer },
        });

        const result = await pullOrgPrivilegesConfig({ state: tenant.state });

        expect(result.fileSet.files.map((f) => f.path)).not.toContain(
          `${FOLDER}/alphaOrgPrivileges.json`
        );
        expect(result.findings.map((finding) => finding.kind)).toContain(
          'unreadable'
        );
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(removedByCleaning(result.fileSet, EXISTING)).toEqual([]);
      }
    );

    it.each([
      ['the _id of another config entity', 'managed'],
      ['the _id of an id that is not one name', 'a/bOrgPrivileges'],
      ['the _id of an id that holds ${', '${X}OrgPrivileges'],
      [
        'the _id of another entity of the type that answers for itself',
        'bravoOrgPrivileges',
      ],
      [
        'the valid _id of another entity of the type that nothing else claims',
        'charlieOrgPrivileges',
      ],
      [
        'the valid _id of another entity of the type that the tenant does not list',
        'bravoOrgPrivileges',
        { [GET('bravoOrgPrivileges')]: { status: 404, data: { code: 404 } } },
      ],
      [
        'the _id of the same entity written in another case',
        'AlphaOrgPrivileges',
      ],
      ['the _id of the privilege assignments', 'privilegeAssignments'],
    ])(
      'owns no folder for %s: it is a finding of the entity that was asked for, written as no file, and a consumer that cleans owned folders must not remove the file of that entity',
      async (_name, foreign, more = {}) => {
        const tenant = routedTenant({
          ...goldenRoutes(),
          [GET('alphaOrgPrivileges')]: {
            data: { _id: foreign, privileges: [{ name: 'foreign-answer' }] },
          },
          ...more,
        });

        const result = await pullOrgPrivilegesConfig({ state: tenant.state });

        expect(result.fileSet.files.map((f) => f.path)).not.toContain(
          `${FOLDER}/alphaOrgPrivileges.json`
        );
        expect(
          result.findings.filter(({ id }) => id === 'alphaOrgPrivileges')
        ).toEqual([
          {
            kind: 'unreadable',
            id: 'alphaOrgPrivileges',
            message:
              'the tenant answered with another configuration than the one that was asked for',
          },
        ]);
        // nothing of the answer is written, under the id that was asked for or under the one it holds
        for (const file of result.fileSet.files) {
          expect(file.content).not.toContain('foreign-answer');
        }
        expect(
          JSON.stringify(
            result.findings.filter(({ id }) => id === 'alphaOrgPrivileges')
          )
        ).not.toContain(foreign);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(removedByCleaning(result.fileSet, EXISTING)).toEqual([]);
      }
    );

    it('owns no folder when the privilege assignments are answered with the entity of a realm, and writes the entity of that realm from its own answer only', async () => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('privilegeAssignments')]: {
          data: { _id: 'alphaOrgPrivileges', privileges: [] },
        },
      });

      const result = await pullOrgPrivilegesConfig({ state: tenant.state });

      expect(result.fileSet.files.map((f) => f.path)).toEqual([
        `${FOLDER}/alphaOrgPrivileges.json`,
        `${FOLDER}/bravoOrgPrivileges.json`,
      ]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'privilegeAssignments'],
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it('gives the finding of the id that was asked for, with the sentence of another configuration, for an answer whose _id is the empty text', async () => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('alphaOrgPrivileges')]: {
          data: { _id: '', privileges: [{ name: 'foreign-answer' }] },
        },
      });

      const result = await pullOrgPrivilegesConfig({ state: tenant.state });

      // the text is an _id that is not the id that was asked for: the entity that failed is named, as for the _id of another entity
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alphaOrgPrivileges',
          message:
            'the tenant answered with another configuration than the one that was asked for',
        },
      ]);
      expect(result.fileSet.files.map((f) => f.path)).toEqual([
        `${FOLDER}/bravoOrgPrivileges.json`,
        `${FOLDER}/privilegeAssignments.json`,
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it.each([
      ['an empty object', {}],
      ['a list', []],
      ['a text', 'oops'],
      ['nothing (null)', null],
      ['an _id that is a number', { _id: 5 }],
    ])(
      'gives one finding for %s that names no id, as the split gives it for an entry that holds none, and writes no file for the entity',
      async (_name, answer) => {
        const tenant = routedTenant({
          ...goldenRoutes(),
          [GET('alphaOrgPrivileges')]: { data: answer },
        });

        const result = await pullOrgPrivilegesConfig({ state: tenant.state });

        // an answer that holds no _id that is a text has no id to name (the finding of the split); not the sentence of another configuration
        expect(result.findings).toEqual([
          {
            kind: 'unreadable',
            message:
              'the entry is not an object that holds an id that is a text',
          },
        ]);
        expect(result.fileSet.files.map((f) => f.path)).toEqual([
          `${FOLDER}/bravoOrgPrivileges.json`,
          `${FOLDER}/privilegeAssignments.json`,
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('checks the _id of the answer for the one realm that was asked for as well: the entity of another realm is no file of this one', async () => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('alphaOrgPrivileges')]: {
          data: { _id: 'charlieOrgPrivileges', privileges: [] },
        },
      });

      const result = await pullOrgPrivilegesConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([
        GET('privilegeAssignments'),
        GET('alphaOrgPrivileges'),
      ]);
      expect(result.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'alphaOrgPrivileges',
          message:
            'the tenant answered with another configuration than the one that was asked for',
        },
      ]);
      expect(result.fileSet.files.map((f) => f.path)).toEqual([
        `${FOLDER}/privilegeAssignments.json`,
      ]);
      expect(result.fileSet.ownedFolders).toEqual([]);
    });

    it.each([
      ['alpha, then Alpha', ['alpha', 'Alpha']],
      ['Alpha, then alpha', ['Alpha', 'alpha']],
    ])(
      'keeps the entity whose id sorts first for two realms of one name in two cases, whichever the tenant lists first (%s), and owns no folder',
      async (_name, realmNames) => {
        const tenant = routedTenant({
          ...goldenRoutes(),
          [REALMS_ROUTE]: realmsAnswer('/', ...realmNames),
          [GET('AlphaOrgPrivileges')]: {
            data: { _id: 'AlphaOrgPrivileges', privileges: [] },
          },
        });

        const result = await pullOrgPrivilegesConfig({ state: tenant.state });

        expect(tenant.seen()).toEqual([
          REALMS_ROUTE,
          GET('privilegeAssignments'),
          ...realmNames.map((name) => GET(`${name}OrgPrivileges`)),
        ]);
        expect(result.fileSet.files.map((f) => f.path)).toEqual([
          `${FOLDER}/AlphaOrgPrivileges.json`,
          `${FOLDER}/privilegeAssignments.json`,
        ]);
        expect(result.findings).toEqual([
          {
            kind: 'collision',
            id: 'alphaOrgPrivileges',
            firstId: 'AlphaOrgPrivileges',
            message: 'another object has the same file name',
          },
        ]);
        expect(result.fileSet.ownedFolders).toEqual([]);
      }
    );

    it('keeps the folder owned when every entity gave its file or does not exist, so that a consumer removes what the tenant no longer has', async () => {
      const tenant = routedTenant({
        ...goldenRoutes(),
        [GET('bravoOrgPrivileges')]: { status: 404, data: { code: 404 } },
      });

      const result = await pullOrgPrivilegesConfig({ state: tenant.state });

      expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
      expect(removedByCleaning(result.fileSet, EXISTING)).toEqual([
        `${FOLDER}/bravoOrgPrivileges.json`,
      ]);
    });
  });

  it('gives one finding that names the list when the list of realms cannot be read, and reads nothing else', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: { status: 403, data: { message: 'no' } },
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
    expect(result.fileSet.files).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([]);
    expect(result.findings).toEqual([
      {
        kind: 'unreadable',
        id: 'realms',
        message: 'the list of realms could not be read (HTTP 403)',
      },
    ]);
  });

  it('refuses a realm whose name is not one name before any request, and reads the others', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: realmsAnswer('alpha', '..', 'a%2fb', ';x', '${REALM}'),
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('privilegeAssignments'),
      GET('alphaOrgPrivileges'),
    ]);
    expect(result.findings.map(({ kind }) => kind)).toEqual([
      'refused',
      'refused',
      'refused',
      'refused',
    ]);
    expect(result.fileSet.files).toHaveLength(2);
    // the tenant lists realms whose entities were not read: the set lacks what they have, so it owns no folder
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('owns no folder for a realm whose name is too long for a folder: the entity of that realm was not read', async () => {
    const long = 'x'.repeat(300);
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: realmsAnswer('alpha', long),
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('privilegeAssignments'),
      GET('alphaOrgPrivileges'),
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', long],
    ]);
    expect(result.fileSet.files).toHaveLength(2);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('refuses a realm that is a path of names when the id made from it is not one name, before any request', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [REALMS_ROUTE]: realmsAnswer('alpha', 'a/b'),
    });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([
      REALMS_ROUTE,
      GET('privilegeAssignments'),
      GET('alphaOrgPrivileges'),
    ]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['refused', 'a/bOrgPrivileges'],
    ]);
    expect(result.fileSet.files).toHaveLength(2);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('takes the default realm key for every realm: the list of realms is read, and a realm without an entity is a notice', async () => {
    const tenant = routedTenant(
      {
        ...goldenRoutes(),
        [GET('privileges')]: { status: 404, data: { code: 404 } },
      },
      { deployment: 'forgeops' }
    );

    const result = await pullOrgPrivilegesConfig({
      realm: Constants.DEFAULT_REALM_KEY,
      state: tenant.state,
    });

    expect(tenant.seen()[0]).toBe(REALMS_ROUTE);
    expect(result.findings).toEqual([
      { kind: 'notice', id: 'privileges', message: 'it does not exist' },
    ]);
    expect(result.fileSet.ownedFolders).toEqual([FOLDER]);
  });

  it('takes the root realm of a deployment that is not Cloud for one realm that was asked for: no list of realms, its entity `privileges`, and no folder owned', async () => {
    const tenant = routedTenant(
      {
        ...goldenRoutes(),
        [GET('privileges')]: { data: { _id: 'privileges', privileges: [] } },
      },
      { deployment: 'forgeops' }
    );

    const result = await pullOrgPrivilegesConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      GET('privilegeAssignments'),
      GET('privileges'),
    ]);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/privilegeAssignments.json`,
      `${FOLDER}/privileges.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('sends nothing with a token of another scope: every entity is a finding, and no request for it goes out', async () => {
    const tenant = routedTenant(goldenRoutes(), { scope: 'fr:am:*' });

    const result = await pullOrgPrivilegesConfig({ state: tenant.state });

    expect(tenant.seen()).toEqual([REALMS_ROUTE]);
    expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
      ['unreadable', 'privilegeAssignments'],
      ['unreadable', 'alphaOrgPrivileges'],
      ['unreadable', 'bravoOrgPrivileges'],
    ]);
  });

  it('takes an answer that is not an entity for an unreadable entry, not for an empty one', async () => {
    const tenant = routedTenant({
      ...goldenRoutes(),
      [GET('alphaOrgPrivileges')]: { data: 'not an object' as never },
    });

    const result = await pullOrgPrivilegesConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
    expect(result.fileSet.files.map((f) => f.path)).toEqual([
      `${FOLDER}/privilegeAssignments.json`,
    ]);
  });
});

describe('the merge', () => {
  it('reads only the .json files of the folder, in the order of their paths, and nothing else', async () => {
    const merged = await mergeOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/b.json`]: file('bravoOrgPrivileges'),
        [`${FOLDER}/a.json`]: file('alphaOrgPrivileges'),
        [`${FOLDER}/notes.txt`]: 'not json',
        'other/c.json': file('cOrgPrivileges'),
      }),
      state: routedTenant({}).state,
    });

    expect(merged.map((read) => read.id)).toEqual([
      'alphaOrgPrivileges',
      'bravoOrgPrivileges',
    ]);
  });

  it('gives a file whose id is not an organization privileges id as a result with its path and an error that never holds the id', async () => {
    const merged = await mergeOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/m.json`]: file('managed'),
        [`${FOLDER}/n.json`]: file('OrgPrivileges'),
      }),
      state: routedTenant({}).state,
    });

    expect(merged.map((read) => read.id)).toEqual([
      `${FOLDER}/m.json`,
      `${FOLDER}/n.json`,
    ]);
    for (const read of merged) {
      expect(read.error).toBeInstanceOf(FrodoError);
      expect(everythingOf(read.error)).not.toContain('"managed"');
    }
    // the sentence says which file and what an id of the type is, and not what the file holds
    expect(merged[0].error?.message).toBe(
      `The file ${FOLDER}/m.json does not hold the id of an organization privileges configuration: it is not privilegeAssignments, privileges or a name that ends in OrgPrivileges.`
    );
  });

  it('gives the file of the entity `privileges` as a result with its path and an error on Cloud, and as the entity when the deployment is not Cloud', async () => {
    const reader = readerOf({
      [`${FOLDER}/privileges.json`]: file('privileges'),
    });

    const onCloud = await mergeOrgPrivilegesConfig({
      reader,
      state: routedTenant({}).state,
    });
    const elsewhere = await mergeOrgPrivilegesConfig({
      reader,
      state: routedTenant({}, { deployment: 'forgeops' }).state,
    });

    expect(onCloud).toHaveLength(1);
    expect(onCloud[0].id).toBe(`${FOLDER}/privileges.json`);
    expect(onCloud[0].error).toBeInstanceOf(FrodoError);
    expect(elsewhere.map((read) => [read.id, read.error])).toEqual([
      ['privileges', undefined],
    ]);
  });

  it('gives no file for a folder that does not exist', async () => {
    const merged = await mergeOrgPrivilegesConfig({
      reader: readerOf({}),
      state: routedTenant({}).state,
    });

    expect(merged).toEqual([]);
  });
});

describe('the push', () => {
  /** The files of the golden folder, as a reader has them. */
  const goldenFiles = (): Record<string, string> =>
    Object.fromEntries(
      splitOrgPrivilegesConfig(ENTITIES).fileSet.files.map((f) => [
        f.path,
        f.content,
      ])
    );

  it('writes each entity with one PUT to the url of its id, in the order of the ids, and asks the tenant for no list of realms', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('alphaOrgPrivileges'),
      PUT('bravoOrgPrivileges'),
      PUT('privilegeAssignments'),
    ]);
    expect(outcomes).toEqual([
      { id: 'alphaOrgPrivileges' },
      { id: 'bravoOrgPrivileges' },
      { id: 'privilegeAssignments' },
    ]);
  });

  it('sends the body of the file, `${` that the pull escaped as the text it was, and nothing that the file did not hold', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    await pushOrgPrivilegesConfig({
      reader: readerOf(goldenFiles()),
      state: tenant.state,
    });

    const bodies = Object.fromEntries(
      tenant.requests().map(({ path, body }) => [path, body])
    );
    expect(bodies['/openidm/config/bravoOrgPrivileges']).toEqual(
      entityOf('bravoOrgPrivileges')
    );
    expect(bodies['/openidm/config/privilegeAssignments']).toEqual(
      entityOf('privilegeAssignments')
    );
  });

  it('takes the id of an entity from its file and never from the name of the file', async () => {
    const tenant = routedTenant(
      { 'PUT *': { data: {} } },
      { deployment: 'forgeops' }
    );

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/renamed.json`]: file('alphaOrgPrivileges'),
        [`${FOLDER}/bravoOrgPrivileges.json`]: file('privileges'),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('alphaOrgPrivileges'),
      PUT('privileges'),
    ]);
    expect(outcomes.map(({ id }) => id)).toEqual([
      'alphaOrgPrivileges',
      'privileges',
    ]);
  });

  it('refuses the file of the entity `privileges` on Cloud, whose root realm has no organization privileges and where a pull never reads it: no request, the error of its outcome has the path, and the other files are pushed', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/alphaOrgPrivileges.json`]: file('alphaOrgPrivileges'),
        [`${FOLDER}/privileges.json`]: file('privileges'),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alphaOrgPrivileges')]);
    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]).toEqual({ id: 'alphaOrgPrivileges' });
    expect(outcomes[1].id).toBe(`${FOLDER}/privileges.json`);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[1].error)).toContain('root realm');
    // the sentence of the refusal itself names the file, apart from the one that the push puts around it ("Error processing ...")
    expect(everythingOf(outcomes[1].error)).toContain(
      `The file ${FOLDER}/privileges.json holds the id of the organization privileges of the root realm`
    );
  });

  it('writes the file of the entity `privileges` when the deployment is not Cloud: the root realm has one there', async () => {
    const tenant = routedTenant(
      { 'PUT *': { data: {} } },
      { deployment: 'classic' }
    );

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({ [`${FOLDER}/privileges.json`]: file('privileges') }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('privileges')]);
    expect(outcomes).toEqual([{ id: 'privileges' }]);
  });

  it('writes a file for a realm that the tenant does not have: no realm is looked up', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({ [`${FOLDER}/z.json`]: file('zionOrgPrivileges') }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('zionOrgPrivileges')]);
    expect(outcomes).toEqual([{ id: 'zionOrgPrivileges' }]);
  });

  it('sends nothing for a file whose id is another config entity of the tenant or one that is not one name, a filled one included, and the error never holds the id', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    tenant.state.setEnv('LEAKED', 'zion/leaked-secret-name');

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('managed'),
        [`${FOLDER}/b.json`]: file('script/leaked-secret-name'),
        [`${FOLDER}/c.json`]: file('../managed/xOrgPrivileges'),
        [`${FOLDER}/d.json`]: file('${LEAKED}OrgPrivileges'),
        [`${FOLDER}/e.json`]: file('OrgPrivileges'),
        [`${FOLDER}/f.json`]: '{}\n',
        [`${FOLDER}/g.json`]: file('alphaOrgPrivileges'),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([PUT('alphaOrgPrivileges')]);
    expect(outcomes.filter(({ error }) => error)).toHaveLength(6);
    for (const outcome of outcomes.filter(({ error }) => error)) {
      expect(outcome.id.startsWith(`${FOLDER}/`)).toBe(true);
      const text = everythingOf(outcome.error);
      expect(text).not.toContain('leaked-secret-name');
      expect(text).not.toContain('LEAKED');
      expect(text).not.toContain('"managed"');
    }
  });

  it('makes an entity that the tenant refuses the error of its outcome and pushes the others', async () => {
    const tenant = routedTenant({
      [PUT('alphaOrgPrivileges')]: { status: 500, data: { message: 'boom' } },
      [PUT('bravoOrgPrivileges')]: { data: {} },
    });

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('alphaOrgPrivileges'),
        [`${FOLDER}/b.json`]: file('bravoOrgPrivileges'),
      }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([
      PUT('alphaOrgPrivileges'),
      PUT('bravoOrgPrivileges'),
    ]);
    expect(outcomes[0].id).toBe('alphaOrgPrivileges');
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    expect(outcomes[1]).toEqual({ id: 'bravoOrgPrivileges' });
  });

  it('keeps the request that failed, and so the bearer token of the state, out of everything that the outcome of a refused entity gives a caller', async () => {
    const CANARY = 'canary-bearer-b1-7f3a91';
    const tenant = routedTenant({
      [PUT('alphaOrgPrivileges')]: { status: 500, data: { message: 'boom' } },
      [PUT('bravoOrgPrivileges')]: { data: {} },
    });
    tenant.state.setBearerTokenMeta({
      access_token: CANARY,
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('alphaOrgPrivileges', { note: 'body-b1' }),
        [`${FOLDER}/b.json`]: file('bravoOrgPrivileges'),
      }),
      state: tenant.state,
    });

    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
    // what the caller can reach through the error, its causes, the outcome and the list of outcomes
    for (const shown of [outcomes[0].error, outcomes[0], outcomes]) {
      const text = reachableTextOf(shown);
      expect(text).not.toContain(CANARY);
      expect(text).not.toContain('Bearer ');
      expect(text).not.toContain('body-b1');
    }
    // the failure itself is still there: the status that the tenant answered, and the entity
    expect(reachableTextOf(outcomes[0])).toContain('500');
    expect(reachableTextOf(outcomes[0])).toContain('alphaOrgPrivileges');
    // and as data, down the chain of the error: the copy keeps the errors, the code and the answer of the server, as a caller reads
    // them, and not only their text
    const chain = chainOf(outcomes[0].error) as {
      isAxiosError?: boolean;
      code?: string;
      httpStatus?: number;
      response?: { status?: number; data?: { message?: string } };
    }[];
    expect(chain.length).toBeGreaterThan(2);
    const request = chain.find(({ isAxiosError }) => isAxiosError);
    expect(request?.code).toBe('ERR_BAD_RESPONSE');
    expect(request?.response?.status).toBe(500);
    expect(request?.response?.data?.message).toBe('boom');
    expect(chain.some(({ httpStatus }) => httpStatus === 500)).toBe(true);
  });

  it('fills the placeholders of a file from the state, and fails the file whose placeholder has no value without showing a value', async () => {
    const tenant = routedTenant({ 'PUT *': { data: {} } });
    tenant.state.setEnv('ORG_NAME', 'filled-by-the-state');

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({
        [`${FOLDER}/a.json`]: file('alphaOrgPrivileges', {
          note: '${ORG_NAME}',
        }),
        [`${FOLDER}/b.json`]: file('bravoOrgPrivileges', { note: '${GONE}' }),
      }),
      state: tenant.state,
    });

    expect(tenant.requests().map(({ body }) => body)).toEqual([
      { _id: 'alphaOrgPrivileges', note: 'filled-by-the-state' },
    ]);
    expect(outcomes[1].error).toBeInstanceOf(FrodoError);
    expect(everythingOf(outcomes[1].error)).not.toContain(
      'filled-by-the-state'
    );
  });

  it('sends nothing with a token of another scope', async () => {
    const tenant = routedTenant(
      { 'PUT *': { data: {} } },
      { scope: 'fr:am:*' }
    );

    const outcomes = await pushOrgPrivilegesConfig({
      reader: readerOf({ [`${FOLDER}/a.json`]: file('alphaOrgPrivileges') }),
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(outcomes[0].error).toBeInstanceOf(FrodoError);
  });

  it('rejects when the reader cannot list the folder `org-privileges`', async () => {
    const tenant = routedTenant({});
    const reader = {
      listDirectory: async () => {
        throw new Error('no access');
      },
      readFile: async () => undefined,
    };

    await expect(
      pushOrgPrivilegesConfig({ reader, state: tenant.state })
    ).rejects.toBeInstanceOf(FrodoError);
  });
});

describe('a pull then a push of the texts that hold `${`', () => {
  it.each(ROUND_TRIP_TEXTS)(
    'gives back the text with $name',
    async ({ text }) => {
      const answered = {
        _id: 'alphaOrgPrivileges',
        privileges: [{ name: 'x', description: text }],
      };
      const pulling = routedTenant({
        [GET('privilegeAssignments')]: {
          data: entityOf('privilegeAssignments'),
        },
        [GET('alphaOrgPrivileges')]: { data: answered },
      });
      const pulled = await pullOrgPrivilegesConfig({
        realm: 'alpha',
        state: pulling.state,
      });
      const pushing = routedTenant({ 'PUT *': { data: {} } });

      await pushOrgPrivilegesConfig({
        reader: readerOf(
          Object.fromEntries(
            pulled.fileSet.files.map((f) => [f.path, f.content])
          )
        ),
        state: pushing.state,
      });

      const sent = pushing
        .requests()
        .find(({ path }) => path.endsWith('/alphaOrgPrivileges'))?.body as {
        privileges: { description: string }[];
      };
      expect(sent.privileges[0].description).toBe(text);
    }
  );
});

describe('the methods of the facade use the state of their instance', () => {
  it('pull and push go through the instance that they are called on', async () => {
    const library = FrodoLib({
      host: 'https://openam-facade-5.example.com/am',
      deploymentType: 'cloud',
    });
    library.state.setUseBearerTokenForAmApis(true);
    library.state.setBearerTokenMeta({
      access_token: 'sample-bearer-token',
      token_type: 'Bearer',
      scope: 'fr:am:* fr:idm:*',
      expires_in: 3600,
      expires: Date.now() + 60 * 60 * 1000,
    } as never);
    const tenant = routedTenant({
      ...goldenRoutes(),
      'PUT *': { data: {} },
    });

    const pulled = await library.idm.config.pullOrgPrivilegesConfig('bravo');
    const pushed = await library.idm.config.pushOrgPrivilegesConfig(
      readerOf(
        Object.fromEntries(pulled.fileSet.files.map((f) => [f.path, f.content]))
      )
    );

    expect(tenant.seen()).toEqual([
      GET('privilegeAssignments'),
      GET('bravoOrgPrivileges'),
      PUT('bravoOrgPrivileges'),
      PUT('privilegeAssignments'),
    ]);
    expect(pushed).toEqual([
      { id: 'bravoOrgPrivileges' },
      { id: 'privilegeAssignments' },
    ]);
  });
});
