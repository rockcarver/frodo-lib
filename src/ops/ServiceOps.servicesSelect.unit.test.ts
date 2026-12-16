/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ServiceOps.servicesSelect
 *
 * What is true of the pull and the push of the services as a file set when they are given `select`, which names one service by
 * its id (`pullServicesConfig` and `pushServicesConfig` in `src/ops/ServiceOps.ts`, and the methods of the facade). A service has
 * no name of its own that a file or a list holds, so the services take an id and refuse the other two members of a selection.
 * What they do when `select` is left out is in `FileSetSelect.defaults.themesServices.unit.test.ts`; the engine under them is in
 * `internal/FileSetEngine.select.unit.test.ts`.
 *
 * - The pull reads the list of services of each realm, and then reads only the selected service (and its descendents): its files
 *   are the files of the full pull for that service, byte for byte; a realm whose list holds no such service says so; the set
 *   owns no folder, because a set that holds one service must not make a caller remove the others.
 * - The push reads every file of the folder of a realm up to its JSON, and reads the descendents of, checks the ESVs of, and
 *   writes only the selected service; a file that cannot be used is an error, or is left alone when the selected service is in
 *   another file.
 * - A selection that is refused sends nothing: a finding for the pull, a throw for the push.
 *
 * Hermetic: the services of the sample data and the golden folder of the services, a tenant that is an axios adapter, a reader
 * over memory; no tenant, no recording.
 */
import { REALMS_ROUTE } from '../test/utils/AgentFamilyKit';
import {
  countingReader,
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  goldenServiceFiles,
  SERVICE_DESCENDENTS,
  SERVICE_ENTITIES,
  SERVICE_GET,
  SERVICE_LIST,
  SERVICE_PUT,
  servicesTenant,
  summaryOf,
  withPolluted,
} from '../test/utils/ThemesServicesKit';
import { type PullResult } from './OpsTypes';
import { pullServicesConfig, pushServicesConfig } from './ServiceOps';

afterEach(restoreAdapter);

const COMMAND_LINE_WORDS = /--[a-z]|\bfrodo (config|conn)\b|\bcommand line\b/;

const FOLDER = (realm: string) => `realms/${realm}/services`;

/** A service as an entry of the answer, with the members that matter. */
const service = (id: unknown, more: object = {}) => ({
  _id: '',
  _rev: '1',
  _type: { _id: id, name: String(id), collection: false },
  ...more,
});

const serviceFile = (members: object) =>
  `${JSON.stringify(members, null, 2)}\n`;

/** The requests that write, by their line. */
const writesOf = (tenant: ReturnType<typeof servicesTenant>) =>
  tenant.seen().filter((line) => line.startsWith('PUT '));

/** The requests that a pull sends for one service. */
const READS_OF = (realm: string, id: string) => [
  SERVICE_DESCENDENTS(realm, id),
  SERVICE_GET(realm, id),
];

/** The golden services: three descendents and one service that is never written to a file. */
const SOCIAL = 'SocialIdentityProviders';

describe('pullServicesConfig with select', () => {
  let full: PullResult;
  const filesOfFullPull = (...ids: string[]) =>
    full.fileSet.files.filter(({ path }) =>
      ids.some(
        (id) =>
          path === `${FOLDER('alpha')}/${id}.json` ||
          path.startsWith(`${FOLDER('alpha')}/${id}/`) ||
          path === `${FOLDER('bravo')}/${id}.json`
      )
    );
  beforeAll(async () => {
    full = await pullServicesConfig({ state: servicesTenant().state });
  });

  describe('what is requested', () => {
    it('reads the list of every realm that is read, and the one service that is selected and nothing of the others', async () => {
      const tenant = servicesTenant();

      await pullServicesConfig({
        select: { id: 'baseurl' },
        state: tenant.state,
      });

      expect([...tenant.seen()].sort()).toEqual(
        [
          REALMS_ROUTE,
          SERVICE_LIST('alpha'),
          SERVICE_LIST('bravo'),
          ...READS_OF('alpha', 'baseurl'),
        ].sort()
      );
    });

    it('sends 3 requests for one service of one realm, where the pull of every service of the realm sends 11', async () => {
      // the tenant that is made last gets every request, so each is made right before the pull that uses it
      const every = servicesTenant();
      await pullServicesConfig({ realm: 'alpha', state: every.state });
      const one = servicesTenant();
      await pullServicesConfig({
        realm: 'alpha',
        select: { id: SOCIAL },
        state: one.state,
      });

      expect(every.seen()).toHaveLength(11);
      expect(one.seen()).toHaveLength(3);
      expect([...one.seen()].sort()).toEqual(
        [SERVICE_LIST('alpha'), ...READS_OF('alpha', SOCIAL)].sort()
      );
    });

    it('sends only the list for a realm that does not list the service, and no read at all', async () => {
      const tenant = servicesTenant();

      await pullServicesConfig({
        realm: 'bravo',
        select: { id: 'baseurl' },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([SERVICE_LIST('bravo')]);
    });
  });

  describe('by id', () => {
    it.each([['baseurl'], [SOCIAL], ['session']])(
      'gives the files of the full pull for %s, byte for byte, and no other file, and owns no folder',
      async (id) => {
        const result = await pullServicesConfig({
          realm: 'alpha',
          select: { id },
          state: servicesTenant().state,
        });

        expect(result.fileSet.files).toEqual(
          filesOfFullPull(id).filter(({ path }) => path.includes('/alpha/'))
        );
        expect(result.fileSet.files.length).toBeGreaterThan(0);
        expect(result.fileSet.ownedFolders).toEqual([]);
        expect(result.findings).toEqual([]);
      }
    );

    it('gives the files of every realm that lists the service, and one unreadable finding for each realm that does not, with the realm folder and the id', async () => {
      const result = await pullServicesConfig({
        select: { id: 'session' },
        state: servicesTenant().state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha')}/session.json`,
        `${FOLDER('bravo')}/session.json`,
      ]);
      expect(result.findings).toEqual([]);

      const missing = await pullServicesConfig({
        select: { id: 'baseurl' },
        state: servicesTenant().state,
      });

      expect(missing.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha')}/baseurl.json`,
      ]);
      expect(missing.findings).toEqual([
        {
          kind: 'unreadable',
          id: 'bravo/baseurl',
          message: 'the realm has no object with this id',
        },
      ]);
      expect(Object.hasOwn(missing.findings[0], 'name')).toBe(false);
    });

    it.each([
      ['in another case', 'BASEURL'],
      ['with a blank', ' baseurl'],
      ['as the start of an id', 'base'],
    ])('compares the id as it is: not %s', async (_what, id) => {
      const tenant = servicesTenant();

      const result = await pullServicesConfig({
        realm: 'alpha',
        select: { id },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
      expect(tenant.seen()).toEqual([SERVICE_LIST('alpha')]);
    });

    it('says that the service that is never written to a file is not, and has no finding for the realm that lists it', async () => {
      const result = await pullServicesConfig({
        realm: 'alpha',
        select: { id: 'DataStoreService' },
        state: servicesTenant().state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings).toEqual([
        {
          kind: 'notice',
          id: 'alpha/DataStoreService',
          message: 'this service is never written to a file set',
        },
      ]);
    });
  });

  describe('a service that cannot be written, or not whole', () => {
    const entries = [
      service('a'),
      service('b'),
      service('c'),
      service('same'),
      service('Same'),
    ];
    const tenantOf = (more = {}) => servicesTenant({ alpha: entries }, more);

    it('is the unreadable finding of the full pull for a selected service that cannot be read, and nothing is sent for the services that were not selected', async () => {
      const tenant = tenantOf({
        [SERVICE_GET('alpha', 'b')]: { status: 500, data: {} },
      });

      const result = await pullServicesConfig({
        realm: 'alpha',
        select: { id: 'b' },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'alpha/b'],
      ]);
      expect([...tenant.seen()].sort()).toEqual(
        [SERVICE_LIST('alpha'), ...READS_OF('alpha', 'b')].sort()
      );
    });

    it('has no finding for a service that was not selected and cannot be read, and does not read it', async () => {
      const tenant = tenantOf({
        [SERVICE_GET('alpha', 'b')]: { status: 500, data: {} },
      });

      const result = await pullServicesConfig({
        realm: 'alpha',
        select: { id: 'a' },
        state: tenant.state,
      });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha')}/a.json`,
      ]);
      expect(tenant.seen()).not.toContain(SERVICE_GET('alpha', 'b'));
    });

    it('has no collision for a service whose file name is the file name of one that was not read: the services that were not selected are not read, so none can collide', async () => {
      const tenant = tenantOf();

      const result = await pullServicesConfig({
        realm: 'alpha',
        select: { id: 'same' },
        state: tenant.state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha')}/same.json`,
      ]);
      expect(result.findings).toEqual([]);
      expect(tenant.seen()).not.toContain(SERVICE_GET('alpha', 'Same'));
    });
  });

  describe('what is not about the service', () => {
    it('is the finding of the full pull for a realm that cannot be listed, and the other realm is still read', async () => {
      const tenant = servicesTenant(SERVICE_ENTITIES, {
        [SERVICE_LIST('alpha')]: { status: 500, data: {} },
      });

      const result = await pullServicesConfig({
        select: { id: 'session' },
        state: tenant.state,
      });

      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['unreadable', 'alpha'],
      ]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('bravo')}/session.json`,
      ]);
    });

    it('is the notice of the full pull for a realm that does not offer services, and no finding that it lacks the service', async () => {
      const tenant = servicesTenant(SERVICE_ENTITIES, {
        [SERVICE_LIST('bravo')]: {
          status: 403,
          data: {
            code: 403,
            message:
              'This operation is not available in PingOne Advanced Identity Cloud.',
          },
        },
      });

      const result = await pullServicesConfig({
        realm: 'bravo',
        select: { id: 'session' },
        state: tenant.state,
      });

      expect(result.fileSet.files).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['notice', 'bravo'],
      ]);
    });

    it('is the notice of the full pull for the root realm of a Cloud deployment, with no request', async () => {
      const tenant = servicesTenant();

      const result = await pullServicesConfig({
        realm: '/',
        select: { id: 'session' },
        state: tenant.state,
      });

      expect(tenant.seen()).toEqual([]);
      expect(result.findings.map(({ kind, id }) => [kind, id])).toEqual([
        ['notice', 'root'],
      ]);
    });
  });

  describe('an answer of the tenant that is odd', () => {
    it('lists entries that are not objects or hold no id of their own, which the selection never names and which never make it throw', async () => {
      const tenant = servicesTenant(
        { alpha: [service('wanted')] },
        {
          [SERVICE_LIST('alpha')]: {
            data: {
              result: [
                7,
                'text',
                ['list'],
                { _type: { _id: 'no-id' } },
                { _id: 7 },
                { _id: 'wanted' },
              ],
              resultCount: 7,
              pagedResultsCookie: null,
            },
          },
        }
      );

      const result = await pullServicesConfig({
        realm: 'alpha',
        select: { id: 'wanted' },
        state: tenant.state,
      });

      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        `${FOLDER('alpha')}/wanted.json`,
      ]);
      expect(tenant.seen()).not.toContain(SERVICE_GET('alpha', 'undefined'));
    });

    it('is not given an id by an `_id` in Object.prototype, for an entry of the list that has none of its own', async () => {
      await withPolluted('_id', 'wanted', async () => {
        const tenant = servicesTenant(
          { alpha: [service('wanted')] },
          {
            [SERVICE_LIST('alpha')]: {
              data: {
                result: [{ _type: { _id: 'other' } }],
                resultCount: 1,
                pagedResultsCookie: null,
              },
            },
          }
        );

        const result = await pullServicesConfig({
          realm: 'alpha',
          select: { id: 'wanted' },
          state: tenant.state,
        });

        expect(result.fileSet.files).toEqual([]);
        expect(result.findings.map(({ kind }) => kind)).toEqual(['unreadable']);
        expect(tenant.seen()).toEqual([SERVICE_LIST('alpha')]);
      });
    });
  });

  describe('the findings', () => {
    it('carry no `name`, whatever the services hold: a service has none that a list or a file holds', async () => {
      const result = await pullServicesConfig({
        select: { id: 'baseurl' },
        state: servicesTenant().state,
      });

      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.findings.some((f) => Object.hasOwn(f, 'name'))).toBe(false);
    });

    it('hold neither the id of the service nor a word of a command line in their messages', async () => {
      const result = await pullServicesConfig({
        select: { id: 'baseurl' },
        state: servicesTenant().state,
      });

      for (const { message } of result.findings) {
        expect(message).not.toContain('baseurl');
        expect(message).not.toMatch(COMMAND_LINE_WORDS);
      }
    });
  });
});

describe('pushServicesConfig with select', () => {
  describe('by id', () => {
    it('writes the service and its descendents and no other service, and has an error for a realm whose files hold no such service', async () => {
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(goldenServiceFiles()),
        select: { id: SOCIAL },
        state: tenant.state,
      });

      expect(writesOf(tenant)).toEqual([
        SERVICE_PUT('alpha', SOCIAL),
        SERVICE_PUT('alpha', `${SOCIAL}/githubConfig/github`),
        SERVICE_PUT('alpha', `${SOCIAL}/googleConfig/google`),
      ]);
      expect(summaryOf(outcomes)).toEqual([
        [`alpha/${SOCIAL}`, undefined, undefined],
        ['bravo', 'error', undefined],
      ]);
      expect(outcomes[1].error?.message).toBe(
        'No file of the realm holds the object that was selected.'
      );
    });

    it('sends for the selected service the writes that the push of every service sends for it', async () => {
      // the tenant that is made last gets every request, so each is made right before the push that uses it
      const every = servicesTenant();
      await pushServicesConfig({
        reader: readerOf(goldenServiceFiles()),
        realm: 'alpha',
        state: every.state,
      });
      const one = servicesTenant();
      await pushServicesConfig({
        reader: readerOf(goldenServiceFiles()),
        realm: 'alpha',
        select: { id: 'session' },
        state: one.state,
      });

      expect(writesOf(one)).toEqual([SERVICE_PUT('alpha', 'session')]);
      expect(writesOf(every)).toContain(SERVICE_PUT('alpha', 'session'));
      const bodyOf = (tenant: typeof one, line: string) =>
        tenant
          .requests()
          .find(({ method, path }) => `${method} ${path}` === line)?.body;
      expect(bodyOf(one, SERVICE_PUT('alpha', 'session'))).toEqual(
        bodyOf(every, SERVICE_PUT('alpha', 'session'))
      );
    });

    it('writes the service of every realm that holds it', async () => {
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(goldenServiceFiles()),
        select: { id: 'session' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([
        { id: 'alpha/session' },
        { id: 'bravo/session' },
      ]);
      expect(writesOf(tenant)).toEqual([
        SERVICE_PUT('alpha', 'session'),
        SERVICE_PUT('bravo', 'session'),
      ]);
    });

    it('is matched by the id of the file as it is: not in another case, not with a blank, not as the start of an id', async () => {
      for (const id of ['SESSION', ' session', 'sess']) {
        const tenant = servicesTenant();

        const outcomes = await pushServicesConfig({
          reader: readerOf(goldenServiceFiles()),
          realm: 'bravo',
          select: { id },
          state: tenant.state,
        });

        expect(summaryOf(outcomes)).toEqual([['bravo', 'error', undefined]]);
        expect(writesOf(tenant)).toEqual([]);
      }
    });

    it('does not write a service that is not in the files of the realm, and says so with the realm folder for the id of the outcome', async () => {
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(goldenServiceFiles()),
        realm: 'alpha',
        select: { id: 'nowhere' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([['alpha', 'error', undefined]]);
      expect(tenant.seen()).toEqual([]);
    });
  });

  describe('what is read, and what is not', () => {
    it('reads every file of the folder of a realm up to its JSON, and the files of the descendents of the selected service only', async () => {
      const counting = countingReader(goldenServiceFiles());

      await pushServicesConfig({
        reader: counting.reader,
        realm: 'alpha',
        select: { id: 'baseurl' },
        state: servicesTenant().state,
      });

      expect(counting.asked.read.sort()).toEqual([
        `${FOLDER('alpha')}/SocialIdentityProviders.json`,
        `${FOLDER('alpha')}/baseurl.json`,
        `${FOLDER('alpha')}/policyconfiguration.json`,
        `${FOLDER('alpha')}/session.json`,
      ]);
      expect(counting.asked.listed).not.toContain(
        `${FOLDER('alpha')}/${SOCIAL}`
      );
    });

    it('reads the descendents of the selected service, which hold the files of its folder', async () => {
      const counting = countingReader(goldenServiceFiles());

      await pushServicesConfig({
        reader: counting.reader,
        realm: 'alpha',
        select: { id: SOCIAL },
        state: servicesTenant().state,
      });

      expect(counting.asked.listed).toContain(`${FOLDER('alpha')}/${SOCIAL}`);
      expect(counting.asked.read).toEqual(
        expect.arrayContaining([
          `${FOLDER('alpha')}/${SOCIAL}/github.json`,
          `${FOLDER('alpha')}/${SOCIAL}/google.json`,
        ])
      );
    });

    it('has no outcome, no error and no request for a service that was not selected, whose descendent is not valid', async () => {
      const files = {
        ...goldenServiceFiles(),
        [`${FOLDER('alpha')}/${SOCIAL}/broken.json`]: '{ not json',
      };
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'baseurl' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['alpha/baseurl', undefined, undefined],
      ]);
      expect(writesOf(tenant)).toEqual([SERVICE_PUT('alpha', 'baseurl')]);
    });

    it('fills the placeholders of every file, so that a service is matched by the id that its placeholders make', async () => {
      const tenant = servicesTenant();
      tenant.state.setEnv('SERVICE_ID', 'filled');
      const files = {
        [`${FOLDER('alpha')}/a.json`]: serviceFile(service('${SERVICE_ID}')),
      };

      const outcomes = await pushServicesConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'filled' },
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: 'alpha/filled' }]);
      expect(writesOf(tenant)).toEqual([SERVICE_PUT('alpha', 'filled')]);
    });
  });

  describe('a file that cannot be used', () => {
    const FILES: Record<string, string> = {
      [`${FOLDER('alpha')}/a-ok.json`]: serviceFile(service('a-ok')),
      [`${FOLDER('alpha')}/b-noid.json`]: serviceFile({ _id: '', _rev: '1' }),
      [`${FOLDER('alpha')}/d-bad.json`]: serviceFile(service('a%2Fb')),
      [`${FOLDER('alpha')}/f-orphan/x.json`]: serviceFile({
        _id: 'x',
        _type: { _id: 'xType', name: 'x', collection: true },
      }),
    };

    it('is left alone when the selected service was found in another file: its outcome is skipped, has no error and has the path for its id, and the service is written', async () => {
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(FILES),
        realm: 'alpha',
        select: { id: 'a-ok' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['alpha/a-ok', undefined, undefined],
        [`${FOLDER('alpha')}/b-noid.json`, undefined, 'skipped'],
        [`${FOLDER('alpha')}/d-bad.json`, undefined, 'skipped'],
        [`${FOLDER('alpha')}/f-orphan`, undefined, 'skipped'],
      ]);
      expect(writesOf(tenant)).toEqual([SERVICE_PUT('alpha', 'a-ok')]);
    });

    it('keeps its error when no file holds the selected service: the service may be in that file', async () => {
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(FILES),
        realm: 'alpha',
        select: { id: 'nowhere' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`${FOLDER('alpha')}/b-noid.json`, 'error', undefined],
        [`${FOLDER('alpha')}/d-bad.json`, 'error', undefined],
        [`${FOLDER('alpha')}/f-orphan`, 'error', undefined],
      ]);
      expect(tenant.seen()).toEqual([]);
    });

    it('refuses the later of two files that hold the selected id, names the earlier path and not the id, and writes the earlier', async () => {
      const files = {
        [`${FOLDER('alpha')}/a-first.json`]: serviceFile(service('a-ok')),
        [`${FOLDER('alpha')}/b-twin.json`]: serviceFile(service('a-ok')),
      };
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'a-ok' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['alpha/a-ok', undefined, undefined],
        [`${FOLDER('alpha')}/b-twin.json`, 'error', undefined],
      ]);
      expect(everythingOf(outcomes[1].error)).toContain(
        `${FOLDER('alpha')}/a-first.json`
      );
      expect(everythingOf(outcomes[1].error)).not.toContain('a-ok');
      expect(writesOf(tenant)).toEqual([SERVICE_PUT('alpha', 'a-ok')]);
    });

    it('does not hide the error of the selected service when its own descendent fails', async () => {
      const files = {
        ...goldenServiceFiles(),
        [`${FOLDER('alpha')}/${SOCIAL}/z-broken.json`]: '{ not json',
      };
      const tenant = servicesTenant();

      const outcomes = await pushServicesConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: SOCIAL },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        [`${FOLDER('alpha')}/${SOCIAL}.json`, 'error', undefined],
      ]);
      expect(writesOf(tenant)).toEqual([]);
    });
  });

  describe('a write that fails', () => {
    it('is the error of the selected service, and the service of the other realm is written', async () => {
      const tenant = servicesTenant(SERVICE_ENTITIES, {
        [SERVICE_PUT('alpha', 'session')]: {
          status: 500,
          data: { message: 'boom' },
        },
      });

      const outcomes = await pushServicesConfig({
        reader: readerOf(goldenServiceFiles()),
        select: { id: 'session' },
        state: tenant.state,
      });

      expect(summaryOf(outcomes)).toEqual([
        ['alpha/session', 'error', undefined],
        ['bravo/session', undefined, undefined],
      ]);
      expect(everythingOf(outcomes[0].error)).not.toContain('sample-bearer');
    });
  });
});

describe('a selection that the services do not take', () => {
  it.each([
    ['a name', { name: 'Session' }],
    ['prefixes', { prefixes: ['Ses'] }],
  ])(
    'is refused by the pull with a finding and by the push with a throw, before anything is sent, listed or read: %s',
    async (_what, select) => {
      const pulling = servicesTenant();
      const counting = countingReader(goldenServiceFiles());
      const pushing = servicesTenant();

      const pulled = await pullServicesConfig({ select, state: pulling.state });
      const pushed = await pushServicesConfig({
        reader: counting.reader,
        select,
        state: pushing.state,
      }).catch((caught: unknown) => caught);

      expect(pulled.findings).toEqual([
        {
          kind: 'refused',
          message:
            'the selection has a member that this type does not take: it can hold the member id',
        },
      ]);
      expect((pushed as Error).message).toBe(
        'The selection has a member that this type does not take: it can hold the member id.'
      );
      expect(JSON.stringify([pulled, (pushed as Error).message])).not.toMatch(
        COMMAND_LINE_WORDS
      );
      expect(pulling.seen()).toEqual([]);
      expect(pushing.seen()).toEqual([]);
      expect(counting.asked).toEqual({ read: [], listed: [] });
    }
  );
});
