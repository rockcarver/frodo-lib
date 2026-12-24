/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.placeholderIds
 *
 * What every push of a file set does with an id that a placeholder makes (`"_id": "${ID}"`, or `"_id": ${ID}`): it takes it,
 * as the commands did, and judges the filled id by the rule that judges an id that is written out. An id that is not safe is
 * refused and nothing is written for its file, two files that fill to one id are not both written, and no file is read by a
 * name that a placeholder filled. The pushes are the real ones, through the registry of the configuration types, on the golden
 * file set of each type, against a tenant that answers each request by its verb and path and keeps the requests.
 *
 * Unit test: the golden files, a made-up tenant, no recordings.
 */
import { routedTenant } from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  goldenFilesOf,
  PUSHED_TYPES,
  pushOfGolden,
} from '../test/utils/GoldenPushKit';
import { pushSecretsConfig } from './cloud/SecretsOps';

afterEach(restoreAdapter);

/** The types whose object has no id, or one that is a constant of the type and is compared with the filled one. */
const CONSTANT_OR_NO_ID = [
  'access-config',
  'audit',
  'authn',
  'connector-servers',
  'cookie-domains',
  'cors',
  'csp',
  'email-provider',
  'idm-authentication',
  'kba',
  'password-policy',
  'terms-and-conditions',
  'ui-config',
];

type Row = {
  type: string;
  /** The golden file that holds the id. */
  file: string;
  /** The member that holds the id, with a dot between the parts. */
  member: string;
  /**
   * False where two files cannot fill to one id: the file of a policy set lies in the folder of the name that it holds, so a
   * second folder with that name does not exist.
   */
  twice?: false;
  /**
   * For the comparison with an id that is written out: a member that goes, because the type checks it against a written id and
   * not against one that a placeholder made (a `config._id` of another entity id is not sent then, and refused otherwise).
   */
  drop?: string;
  /** For the comparison with an id that is written out: the values that are left out, with the reason at the row. */
  skip?: string[];
  /** True where the object is the whole folder of the file, whatever the file is called. */
  folderOfFile?: true;
  /**
   * False for a name that goes into no path of a request: it is judged as the same name written out is, and what is refused
   * for an id in a path is not refused for it.
   */
  inPath?: false;
};

const agents = 'realms/alpha/realm-config/agents';
const authorization = 'realms/alpha/authorization';

const ROWS: Row[] = [
  // the types that refused an id that a placeholder makes, before they took it
  { type: 'agents', file: `${agents}/WebAgent/zion-web.json`, member: '_id' },
  {
    type: 'aiagents',
    file: `${agents}/AIAgent/banking-assistant.json`,
    member: '_id',
  },
  // the name of an application is looked for in the list of the tenant; the `_id` of its client goes into a path
  {
    type: 'applications',
    file: 'realms/alpha/applications/Zion Portal/application.json',
    member: 'name',
    folderOfFile: true,
    inPath: false,
  },
  {
    type: 'applications',
    file: 'realms/alpha/applications/Zion Portal/oauth2-client.json',
    member: '_id',
    // an application has one client file
    twice: false,
  },
  {
    type: 'authz-policies',
    file: `${authorization}/policy-sets/zion-policy-set/zion-policy-set.json`,
    member: 'name',
    twice: false,
  },
  {
    type: 'authz-policies',
    file: `${authorization}/policy-sets/zion-policy-set/policies/Zion Read.json`,
    member: 'name',
  },
  {
    type: 'authz-policies',
    file: `${authorization}/resource-types/Zion URL.json`,
    member: 'uuid',
  },
  {
    type: 'connector-definitions',
    file: 'sync/connectors/zion.json',
    member: '_id',
  },
  {
    type: 'iga-workflows',
    file: 'iga/workflows/zion-grant/zion-grant.json',
    member: 'id',
  },
  {
    type: 'internal-roles',
    file: 'internal-roles/sample-reviewer.json',
    member: '_id',
  },
  { type: 'locales', file: 'locales/fr.json', member: '_id' },
  {
    type: 'oauth-cimd-profiles',
    file: `${agents}/CIMDProfile/zion-clients.json`,
    member: '_id',
  },
  {
    type: 'oauth-issuers',
    file: `${agents}/TrustedJwtIssuer/zion-issuer.json`,
    member: '_id',
  },
  {
    type: 'oauth-software-publishers',
    file: `${agents}/SoftwarePublisher/zion-publisher.json`,
    member: '_id',
  },
  {
    type: 'org-privileges',
    file: 'org-privileges/alphaOrgPrivileges.json',
    member: '_id',
  },
  { type: 'remote-proxies', file: 'remote-proxies/zion.json', member: '_id' },
  {
    type: 'saml-circles-of-trust',
    file: 'realms/alpha/realm-config/saml/COT/zion-circle.json',
    member: '_id',
  },
  {
    type: 'scripts',
    file: 'realms/alpha/scripts/scripts-config/a1000000-0000-4000-8000-000000000001.json',
    member: '_id',
  },
  {
    type: 'secret-mappings',
    file: 'realms/alpha/secret-mappings/am.services.zion.worker.credential.json',
    member: '_id',
  },
  // tested as soon as the secrets have a push
  {
    type: 'secrets',
    file: 'esvs/secrets/esv-matrix-api-key.json',
    member: '_id',
  },
  {
    type: 'service-objects',
    file: 'service-objects/alpha_user/svc.zion.json',
    member: '_id',
  },
  { type: 'telemetry', file: 'telemetry/otlp/zion-otlp.json', member: 'id' },
  // the types that took it already: the same rules, so that they stay
  {
    type: 'connector-mappings',
    file: 'sync/mappings/systemTrinityGroups_managedRole/systemTrinityGroups_managedRole.json',
    member: 'name',
  },
  {
    type: 'custom-nodes',
    file: 'custom-nodes/nodes/Has Session AM/Has Session AM.json',
    member: '_id',
  },
  {
    type: 'email-templates',
    file: 'email-templates/registration/registration.json',
    member: '_id',
  },
  {
    type: 'endpoints',
    file: 'endpoints/javascript/javascript.json',
    member: '_id',
  },
  {
    type: 'journeys',
    file: 'realms/alpha/journeys/Login/Login.json',
    member: '_id',
  },
  {
    type: 'managed-objects',
    file: 'managed-objects/alpha_role/alpha_role.json',
    member: 'name',
    // an empty value in the state breaks the read of the tenant's configuration, whatever the files hold
    // (https://github.com/rockcarver/frodo-lib/issues/1440)
    skip: [''],
  },
  {
    type: 'saml-providers',
    file: 'realms/alpha/realm-config/saml/hosted/https___zion.example.com_saml2.json',
    member: 'config.entityId',
    drop: 'config._id',
  },
  {
    type: 'schedules',
    file: 'schedules/Javascript/Javascript.json',
    member: '_id',
  },
  {
    type: 'services',
    file: 'realms/alpha/services/SocialIdentityProviders.json',
    member: '_type._id',
  },
  {
    type: 'themes',
    file: 'realms/alpha/themes/Neo Dark/Neo Dark.json',
    member: '_id',
  },
  {
    type: 'variables',
    file: 'esvs/variables/esv-matrix-url.json',
    member: '_id',
  },
];

/** The rows whose type has a push in the registry. */
const TESTED = ROWS.filter(({ type }) => PUSHED_TYPES.includes(type));

it('has a row for every type that has a push and an id that is not a constant, so that a push that is added without one fails here', () => {
  expect(
    PUSHED_TYPES.filter(
      (type) =>
        !CONSTANT_OR_NO_ID.includes(type) &&
        !TESTED.some((row) => row.type === type)
    )
  ).toEqual([]);
});

/** The text of a file with the member set to a value, or to a text that is put in without quotes. */
function withMember(
  text: string,
  member: string,
  value: string,
  withoutQuotes = false
): string {
  const data = JSON.parse(text);
  const parts = member.split('.');
  const last = parts.pop() as string;
  const holder = parts.reduce((at, part) => at[part], data);
  expect(typeof holder[last]).toBe('string');
  holder[last] = withoutQuotes ? '@@WHOLE@@' : value;
  return `${JSON.stringify(data, null, 2)}\n`.replace(
    '"@@WHOLE@@"',
    () => value
  );
}

/** The text of a file without a member. */
function without(text: string, member: string): string {
  const data = JSON.parse(text);
  const parts = member.split('.');
  const last = parts.pop() as string;
  delete parts.reduce((at, part) => at[part], data)[last];
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** The id that the golden file of a row holds. */
function idOf(files: Record<string, string>, { file, member }: Row): string {
  return member
    .split('.')
    .reduce((at, part) => at[part], JSON.parse(files[file])) as string;
}

/**
 * Values that an id may or may not be, by the rule of its type: each is judged as the same value written out is judged. A `${`
 * is written escaped in a file, as a pull writes it.
 */
const VALUES_OF_AN_ID = [
  'zz-plain',
  'zz/../../managed/x',
  '..',
  'zz?_action=x',
  'zz#x',
  'zz%2F',
  'zz\\x',
  ';zz',
  ' zz',
  'zz\u0001',
  'zz\ud800',
  'zz${a}',
  'zz;x',
  '',
  '__proto__',
  'constructor',
];

/** What the types say of the later of two files of one id. */
const A_SECOND_FILE_OF_AN_ID =
  /holds the same|is the id of the file|holds the config\.entityId of the file|holds the service of the file|holds the name of the application of/;

/**
 * The files of a type with a second file for the object of a row: the folder of the object again (its files under their names,
 * and under the name of the new folder for a type that names a file after its folder), or the file again beside the first.
 * @param {Record<string, string>} files the files of the type
 * @param {Row} row the row
 * @param {string} first what the id of the first file is
 * @param {string} second what the id of the second file is
 * @returns {Record<string, string>} the files
 */
function twoFilesOf(
  files: Record<string, string>,
  { file, member, folderOfFile }: Row,
  first: string,
  second: string
): Record<string, string> {
  const parts = file.split('/');
  const name = (parts.pop() as string).replace(/\.json$/, '');
  const folder = parts.join('/');
  const isOwnFolder = folderOfFile || parts[parts.length - 1] === name;
  const copies: Record<string, string> = {};
  for (const [path, text] of Object.entries(files)) {
    if (path === file) {
      const to = folderOfFile
        ? `${folder}~copy/${name}.json`
        : isOwnFolder
          ? `${folder}~copy/${name}~copy.json`
          : path.replace(/\.json$/, '~copy.json');
      copies[to] = withMember(text, member, second);
    } else if (isOwnFolder && path.startsWith(`${folder}/`)) {
      const inCopy = path.replace(`${folder}/`, `${folder}~copy/`);
      copies[inCopy] = text;
      copies[inCopy.replace(`/${name}.`, `/${name}~copy.`)] = text;
    }
  }
  return {
    ...files,
    [file]: withMember(files[file], member, first),
    ...copies,
  };
}

describe.each(TESTED)('the push of $type ($member of $file)', (row) => {
  const { type, file, member } = row;

  it.each([
    ['in quotes', false],
    ['without quotes', true],
  ])(
    'takes an id that a placeholder makes %s, and sends the requests of the id',
    async (_what, withoutQuotes) => {
      const { files, env } = goldenFilesOf(type);
      const id = idOf(files, row);
      const changed = {
        ...files,
        [file]: withMember(files[file], member, '${ZZ_ID}', withoutQuotes),
      };

      const literal = await pushOfGolden(type, files, env);
      const filled = await pushOfGolden(type, changed, {
        ...env,
        ZZ_ID: withoutQuotes ? JSON.stringify(id) : id,
      });

      expect(literal.errors).toEqual([]);
      expect(literal.writes.length).toBeGreaterThan(0);
      expect(filled.errors).toEqual([]);
      expect(filled.requests).toEqual(literal.requests);
    }
  );

  it('judges a filled id as it judges the same id written out, and writes the same', async () => {
    const { files, env } = goldenFilesOf(type);
    const ofEveryObject = Object.getOwnPropertyNames(Object.prototype);
    const compared = row.drop
      ? without(files[file], row.drop as string)
      : files[file];
    for (const value of VALUES_OF_AN_ID) {
      if (row.skip?.includes(value)) continue;
      const inFile = value.replaceAll('${', '\\${');
      const written = await pushOfGolden(
        type,
        { ...files, [file]: withMember(compared, member, inFile) },
        env
      );
      const filled = await pushOfGolden(
        type,
        { ...files, [file]: withMember(compared, member, '${ZZ_ID}') },
        { ...env, ZZ_ID: value }
      );

      expect([value, filled.failed, filled.writes]).toEqual([
        value,
        written.failed,
        written.writes,
      ]);
    }
    // an id such as `__proto__` is a text like any other: no object gets a member from it
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(ofEveryObject);
  });

  // said of the filled id alone: a comparison with the written id cannot see a rule that both lose
  if (row.inPath !== false) {
    it.each([
      ['is not safe', 'zzUnsafe/../../x\u0001'],
      ['holds a `${`', 'zzUnsafe${a}'],
    ])(
      'refuses a filled id that %s, and writes nothing that holds it',
      async (_what, value) => {
        const { files, env } = goldenFilesOf(type);

        const { failed, writes } = await pushOfGolden(
          type,
          { ...files, [file]: withMember(files[file], member, '${ZZ_ID}') },
          { ...env, ZZ_ID: value }
        );

        expect(failed).toBeGreaterThan(0);
        expect(JSON.stringify(writes)).not.toContain('zzUnsafe');
      }
    );
  }

  if (row.twice !== false) {
    it('takes two files whose filled ids differ only in case as it takes two written ids that do', async () => {
      const { files, env } = goldenFilesOf(type);
      const id = idOf(files, row);
      // the case of the first letter behind the last `/`, so that a prefix of the type stays
      const at = id.lastIndexOf('/') + 1;
      const other =
        id.slice(0, at) +
        id
          .slice(at)
          .replace(/[a-z]/i, (letter) =>
            letter === letter.toUpperCase()
              ? letter.toLowerCase()
              : letter.toUpperCase()
          );
      expect(other).not.toBe(id);

      const written = await pushOfGolden(
        type,
        twoFilesOf(files, row, id, other),
        env
      );
      const filled = await pushOfGolden(
        type,
        twoFilesOf(files, row, '${ZZ_ONE}', '${ZZ_TWO}'),
        { ...env, ZZ_ONE: id, ZZ_TWO: other }
      );

      expect([filled.failed, filled.writes]).toEqual([
        written.failed,
        written.writes,
      ]);
    });

    it('writes one of two files that fill to one id, and fails the other with nothing written for it, as for one written id', async () => {
      const { files, env } = goldenFilesOf(type);
      const id = idOf(files, row);
      const literal = await pushOfGolden(type, files, env);
      // the two files hold the id written out, and then each a placeholder of its own that fills to it
      const written = await pushOfGolden(
        type,
        twoFilesOf(files, row, id, id),
        env
      );
      const filled = await pushOfGolden(
        type,
        twoFilesOf(files, row, '${ZZ_ONE}', '${ZZ_TWO}'),
        { ...env, ZZ_ONE: id, ZZ_TWO: id }
      );

      expect(filled.failed).toBeGreaterThan(literal.failed);
      expect(filled.errors.join('\n')).toMatch(A_SECOND_FILE_OF_AN_ID);
      expect([filled.failed, filled.writes]).toEqual([
        written.failed,
        written.writes,
      ]);
      // nothing is written for the second file: there is no write that the push of the one file does not send, and no more
      expect(literal.writes).toEqual(expect.arrayContaining(filled.writes));
      expect(filled.writes.length).toBeLessThanOrEqual(literal.writes.length);
    });
  }
});

describe('the push of secrets with prune, where the filled id decides whose versions are deleted', () => {
  const FILE = 'esvs/secrets/esv-zion-hmac-key.json';

  /** A tenant that holds a secret for each golden file and one that no file names, each with three versions. */
  async function pruned(
    files: Record<string, string>,
    env: Record<string, string>
  ) {
    const held = [
      'esv-matrix-api-key',
      'esv-matrix-signing-pem',
      'esv-other',
      'esv-zion-hmac-key',
      'esv-zion-no-description',
    ];
    const secret = (id: string) => ({
      _id: id,
      activeVersion: '3',
      loaded: true,
      loadedVersion: '3',
    });
    const tenant = routedTenant(
      {
        'GET /environment/variables': {
          data: { result: [], resultCount: 0, pagedResultsCookie: null },
        },
        'GET /environment/secrets': {
          data: {
            result: held.map(secret),
            resultCount: held.length,
            pagedResultsCookie: null,
          },
        },
        'GET /environment/secrets/*': ({ path }) =>
          path.split('?')[0].endsWith('/versions')
            ? {
                data: [1, 2, 3].map((version) => ({
                  version: String(version),
                  status: version === 1 ? 'DISABLED' : 'ENABLED',
                  loaded: version === 3,
                })),
              }
            : { data: secret(path.split('/')[3]) },
        'PUT *': ({ body }) => ({ data: (body ?? {}) as never }),
        'POST *': ({ body }) => ({ data: (body ?? {}) as never }),
        'DELETE *': { data: {} },
      },
      { scope: 'fr:idc:esv:*' }
    );
    tenant.state.setAllowUnresolvedEsvPlaceholders(true);
    tenant.state.setEnvs(env);
    const outcomes = await pushSecretsConfig({
      reader: readerOf(files),
      prune: true,
      state: tenant.state,
    });
    return {
      failed: outcomes.filter(({ error }) => error).length,
      errors: outcomes.flatMap(({ error }) =>
        error ? chainOf(error).map((each) => (each as Error).message) : []
      ),
      writes: tenant
        .requests()
        .filter(({ method }) => method !== 'GET')
        .map(({ method, path }) => `${method} ${path}`),
    };
  }

  it.each([
    ['a secret of the tenant that no file names', 'esv-other'],
    ['the id of another file', 'esv-matrix-api-key'],
    ['the id of another file in another case', 'ESV-MATRIX-API-KEY'],
    ['`__proto__`', '__proto__'],
  ])(
    'deletes and writes for a filled id that is %s what it does for that id written out',
    async (_what, value) => {
      const { files, env } = goldenFilesOf('secrets');

      const written = await pruned(
        { ...files, [FILE]: withMember(files[FILE], '_id', value) },
        env
      );
      const filled = await pruned(
        { ...files, [FILE]: withMember(files[FILE], '_id', '${ZZ_ID}') },
        { ...env, ZZ_ID: value }
      );

      expect([filled.failed, filled.writes]).toEqual([
        written.failed,
        written.writes,
      ]);
    }
  );

  it('deletes the versions of the secret that the value names, and not of the one that the file was pulled from', async () => {
    const { files, env } = goldenFilesOf('secrets');

    const { errors, writes } = await pruned(
      { ...files, [FILE]: withMember(files[FILE], '_id', '${ZZ_ID}') },
      { ...env, ZZ_ID: 'esv-other' }
    );

    expect(errors).toEqual([]);
    expect(writes).toContain(
      'DELETE /environment/secrets/esv-other/versions/2'
    );
    expect(writes.join('\n')).not.toContain('esv-zion-hmac-key');
  });

  it.each([
    ['holds a `${`', 'esv-zzUnsafe${a}'],
    ['is not one name', 'esv-zzUnsafe/../esv-other'],
  ])(
    'deletes and writes nothing for a filled id that %s',
    async (_what, value) => {
      const { files, env } = goldenFilesOf('secrets');

      const { failed, writes } = await pruned(
        { [FILE]: withMember(files[FILE], '_id', '${ZZ_ID}') },
        { ...env, ZZ_ID: value }
      );

      expect(failed).toBe(1);
      expect(writes).toEqual([]);
    }
  );
});
