/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ApplicationOps.applicationsFileSet
 *
 * The applications as a file set (`pullApplicationsConfig` and `splitApplicationsConfig` in `src/ops/ApplicationOps.ts`): one
 * folder for each application with its record and the objects that it owns, the scripts and circles of trust that applications
 * share written once, no secret in any file, and a finding for whatever is not in the set.
 *
 * Hermetic: made-up applications of the sample data, a tenant that is an axios adapter; no tenant, no recording. The golden
 * folder is read, nothing is written. Its files were derived from the rules, not from this code: they do not show that the
 * files are the files of any other program.
 */
import { frodo } from '../lib/FrodoLib';
import { resolveCapabilityMeta } from '../mcp/CapabilityMetadata';
import {
  amRealm,
  listAnswer,
  routedTenant,
  type Route,
} from '../test/utils/AgentFamilyKit';
import {
  APPLICATION,
  APPLICATIONS,
  APPLICATIONS_GOLDEN,
  CIRCLES,
  CLIENT,
  CONNECTOR,
  CONNECTORS,
  METADATA,
  PROVIDER,
  readRoutes,
  SAMPLE_SECRETS,
  sampleInput,
  SCRIPT,
  SCRIPTS,
  STUB_QUERY,
  STUBS,
  SYNC,
} from '../test/utils/ApplicationFileSetKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import { facadePaths, restoreAdapter } from '../test/utils/FileSetTestKit';
import { facadeOf } from '../test/utils/ThemesServicesKit';
import {
  applicationsConfigType,
  pullApplicationsConfig,
  pushApplicationsConfig,
  splitApplicationsConfig,
  type ApplicationContents,
} from './ApplicationOps';
import { splitCirclesOfTrustConfig } from './CirclesOfTrustOps';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { splitConnectorDefinitionsConfig } from './ConnectorOps';
import { splitConnectorMappingsConfig } from './MappingOps';
import { type PullResult } from './OpsTypes';
import { splitSaml2ProvidersConfig } from './Saml2Ops';
import { splitScriptsConfig } from './ScriptOps';

afterEach(restoreAdapter);
afterEach(() => {
  delete (Object.prototype as Record<string, unknown>).oidcId;
});

/** The text of every file of a set, by its path. */
const textsOf = (result: PullResult): Record<string, string> =>
  Object.fromEntries(
    result.fileSet.files.map(({ path, content }) => [path, content])
  );

/** Everything that a caller reads of a result: every file and every finding. */
const everythingIn = (result: PullResult): string =>
  JSON.stringify([result.fileSet, result.findings]);

/** The failing findings of a result. */
const failures = (result: PullResult) =>
  result.findings.filter(
    ({ kind }) => kind !== 'notice' && kind !== 'not-of-type'
  );

/** The paths of the files of one application, relative to its folder. */
const filesOf = (result: PullResult, folder: string): string[] =>
  result.fileSet.files
    .map(({ path }) => path)
    .filter((path) => path.startsWith(`${folder}/`))
    .map((path) => path.slice(folder.length + 1));

const ALPHA = 'realms/alpha/applications';

/** An application record with the fields that a test names. */
const record = (name: string, more: Record<string, unknown> = {}) => ({
  _id: `id-of-${name}`,
  name,
  ...more,
});

/** An OAuth2 client of a confidential application. */
const confidential = (id: string, more: Record<string, unknown> = {}) => ({
  _id: id,
  coreOAuth2ClientConfig: {
    clientType: { inherited: false, value: 'Confidential' },
  },
  ...more,
});

/** A split of the applications of the realm alpha. */
const split = (contents: unknown[], options: Record<string, unknown> = {}) =>
  splitApplicationsConfig({
    applications: { alpha: contents as ApplicationContents[] },
    ...options,
  });

/** A tenant that holds the given applications of the realm alpha only, with what the sample has besides. */
const tenantOf = (
  contents: ApplicationContents[],
  more: Record<string, Route | undefined> = {}
) => {
  const input = sampleInput();
  input.applications = { alpha: contents };
  return routedTenant({ ...readRoutes(input), ...more });
};

describe('the applications on the registry', () => {
  it('are a dynamic type that is visited by realm, between the circles of trust and the AI agents', () => {
    expect(applicationsConfigType).toEqual({
      key: 'applications',
      scope: 'realm',
      isStatic: false,
      deployments: ['cloud', 'forgeops'],
      exportOrder: 390,
      importOrder: 1390,
      pull: pullApplicationsConfig,
      push: pushApplicationsConfig,
      secrets: 'replace',
    });
    expect(ConfigTypeRegistry).toContain(applicationsConfigType);
    const keys = ConfigTypeRegistry.map(({ key }) => key);
    expect(keys.indexOf('saml-circles-of-trust')).toBeLessThan(
      keys.indexOf('applications')
    );
    expect(keys.indexOf('applications')).toBeLessThan(keys.indexOf('aiagents'));
  });

  it('have a pull and a push on the facade, excluded from MCP, and no split or merge there', () => {
    for (const path of [
      'app.pullApplicationsConfig',
      'app.pushApplicationsConfig',
    ]) {
      expect(facadePaths(frodo)).toContain(path);
      expect(resolveCapabilityMeta(path)).toMatchObject({ excluded: true });
    }
    expect(facadePaths(frodo)).not.toContain('app.splitApplicationsConfig');
  });
});

describe('the split of the applications', () => {
  it('gives the files of the golden folder, byte for byte', () => {
    const result = splitApplicationsConfig(sampleInput());

    expect(goldenDifferences(result.fileSet, APPLICATIONS_GOLDEN)).toEqual([]);
    expect(failures(result)).toEqual([]);
  });

  it('gives the same files whatever order the tenant answered in, and does not change what it is given', () => {
    const input = sampleInput();
    const reversed = sampleInput();
    for (const contents of Object.values(reversed.applications)) {
      contents.reverse();
    }

    const result = splitApplicationsConfig(reversed);

    expect(result.fileSet).toEqual(splitApplicationsConfig(input).fileSet);
    expect(input).toEqual(sampleInput());
  });

  it('writes the providers, the connector, the mappings, the scripts and the circles of trust as their own pulls write them', () => {
    const input = sampleInput();
    const texts = textsOf(splitApplicationsConfig(input));
    const [, sso, hr] = input.applications.alpha as any[];

    const providers = textsOf(
      splitSaml2ProvidersConfig({
        providers: { alpha: [sso.identityProvider, sso.serviceProvider] },
      })
    );
    const [idp, sp] = Object.values(providers);
    expect(texts[`${ALPHA}/Matrix SSO/saml/idp.json`]).toBe(idp);
    expect(texts[`${ALPHA}/Matrix SSO/saml/sp.json`]).toBe(sp);

    expect(texts[`${ALPHA}/Zion HR/connector.json`]).toBe(
      splitConnectorDefinitionsConfig([hr.connector]).fileSet.files[0].content
    );

    // a pulled mapping of an application has no revision, and a legacy one has no id
    const stored = (hr.mappings as any[]).map((mapping) => {
      const written = { ...mapping };
      delete written._rev;
      if (written._id.startsWith('sync/')) delete written._id;
      return written;
    });
    for (const file of splitConnectorMappingsConfig(stored).fileSet.files) {
      expect(texts[`${ALPHA}/Zion HR/${file.path.slice('sync/'.length)}`]).toBe(
        file.content
      );
    }

    for (const file of [
      ...splitScriptsConfig({ scripts: input.scripts }).fileSet.files,
      ...splitCirclesOfTrustConfig({ circles: input.circlesOfTrust }).fileSet
        .files,
    ]) {
      expect(texts[file.path]).toBe(file.content);
    }
  });

  it('writes no secret into a file and names no secret in a finding', () => {
    const result = splitApplicationsConfig(sampleInput());
    const everything = everythingIn(result);

    for (const secret of SAMPLE_SECRETS) {
      expect(everything).not.toContain(secret);
    }
    expect(
      textsOf(result)[`${ALPHA}/Zion Portal/oauth2-client.json`]
    ).toContain('"userpassword": "${APP_ALPHA_ZION_PORTAL_CLIENT_SECRET}"');
  });

  it.each([
    ['at the top of a public client', { userpassword: 'sample-held-value' }],
    [
      'in the core settings of the client',
      {
        coreOAuth2ClientConfig: {
          userpassword: 'sample-held-value',
          clientType: { inherited: false, value: 'Public' },
        },
      },
    ],
  ])(
    'writes a placeholder for a password that is %s',
    (_where, held: Record<string, unknown>) => {
      const result = split([
        {
          record: record('Zion', { ssoEntities: { oidcId: 'zion' } }),
          client: { _id: 'zion', ...held },
        },
      ]);

      expect(everythingIn(result)).not.toContain('sample-held-value');
      expect(
        JSON.parse(textsOf(result)[`${ALPHA}/Zion/oauth2-client.json`])
      ).toHaveProperty('userpassword', '${APP_ALPHA_ZION_CLIENT_SECRET}');
    }
  );

  it('writes a placeholder for a key set that holds private key material, and keeps a public one', () => {
    const [oidc] = sampleInput().applications.alpha as any[];
    // made-up text in the place of a private member of a key
    const jwkSet = {
      inherited: false,
      value: JSON.stringify({
        keys: [{ kty: 'RSA', e: 'AQAB', n: 'x', d: 'sample-private-part' }],
      }),
    };

    const held = split([
      {
        ...oidc,
        client: {
          ...oidc.client,
          signEncOAuth2ClientConfig: { jwkSet },
        },
      },
    ]);
    const kept = split([oidc]);

    const keySetOf = (result: PullResult) =>
      JSON.parse(textsOf(result)[`${ALPHA}/Zion Portal/oauth2-client.json`])
        .signEncOAuth2ClientConfig.jwkSet;
    expect(keySetOf(held)).toBe('${APP_ALPHA_ZION_PORTAL_JWKSET}');
    expect(everythingIn(held)).not.toContain('sample-private-part');
    expect(keySetOf(kept)).toContain('sample-modulus');
  });

  it('writes no password placeholder for a public client that has none', () => {
    const result = splitApplicationsConfig(sampleInput());

    expect(
      JSON.parse(
        textsOf(result)[
          'realms/bravo/applications/Matrix Public_SPA/oauth2-client.json'
        ]
      )
    ).not.toHaveProperty('userpassword');
  });

  it('names the variables with the folder of the realm, so that two realms never share one', () => {
    const contents = [
      {
        record: record('Zion-App', { ssoEntities: { oidcId: 'zion' } }),
        client: confidential('zion'),
      },
    ];

    const result = splitApplicationsConfig({
      applications: { alpha: contents, bravo: contents, '/': contents },
    });

    const clients = Object.values(textsOf(result))
      .filter((text) => text.includes('userpassword'))
      .map((text) => JSON.parse(text).userpassword)
      .sort();
    // the client id names the variable, not the name of the application
    expect(clients).toEqual([
      '${APP_ALPHA_ZION_CLIENT_SECRET}',
      '${APP_BRAVO_ZION_CLIENT_SECRET}',
      '${APP_ROOT_ZION_CLIENT_SECRET}',
    ]);
    expect(
      result.findings.filter(({ message }) =>
        message.includes('another application')
      )
    ).toEqual([]);
  });

  it('holds identical files for an object that two applications name', () => {
    const [, sso, hr] = sampleInput().applications.alpha as any[];
    const result = split([
      sso,
      { ...sso, record: { ...sso.record, name: 'Matrix SSO 2' } },
      hr,
      { ...hr, record: { ...hr.record, name: 'Zion HR 2' } },
    ]);
    const texts = textsOf(result);

    expect(texts[`${ALPHA}/Matrix SSO 2/saml/idp.json`]).toBe(
      texts[`${ALPHA}/Matrix SSO/saml/idp.json`]
    );
    expect(texts[`${ALPHA}/Zion HR 2/connector.json`]).toBe(
      texts[`${ALPHA}/Zion HR/connector.json`]
    );
    // no reference of the second copy carries a checksum that tells it from the first
    expect(texts[`${ALPHA}/Zion HR 2/connector.json`]).toContain(
      '&{esv.connector.zionhr.password}'
    );
    expect(failures(result)).toEqual([]);
  });

  it('writes two connectors whose names differ in case only, each with references of its own', () => {
    const contents = ['AD', 'ad'].map((name, place) => ({
      record: record(`Zion ${place}`, { connectorId: name }),
      connector: {
        _id: `provisioner.openicf/${name}`,
        configurationProperties: { password: 'sample-held-value' },
      },
    }));

    const result = split(contents);
    const connectors = result.fileSet.files
      .filter(({ path }) => path.endsWith('/connector.json'))
      .map(
        ({ content }) => JSON.parse(content).configurationProperties.password
      );

    expect(connectors).toHaveLength(2);
    expect(new Set(connectors).size).toBe(2);
    expect(everythingIn(result)).not.toContain('sample-held-value');
  });

  it('gives an application that names one provider for both sides one file', () => {
    const [, sso] = sampleInput().applications.alpha as any[];
    const { record: ssoRecord } = sso;

    const result = split([
      {
        record: {
          ...ssoRecord,
          ssoEntities: {
            ...ssoRecord.ssoEntities,
            spPrivateId: ssoRecord.ssoEntities.idpPrivateId,
          },
        },
        identityProvider: sso.identityProvider,
      },
    ]);

    expect(filesOf(result, `${ALPHA}/Matrix SSO`)).toEqual([
      'application.json',
      'saml/idp.json',
    ]);
    expect(failures(result)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([ALPHA]);
  });
});

describe('what is not in the set of a split', () => {
  const [oidc, sso, hr] = sampleInput().applications.alpha as any[];

  it('is told by a finding when an object that the record names is not given, and the folder is not owned', () => {
    const result = split([
      { record: oidc.record },
      { record: record('Zion Bookmark') },
    ]);

    expect(failures(result)).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Zion Portal',
        message: 'an object that the record names was not given',
      },
    ]);
    expect(filesOf(result, `${ALPHA}/Zion Portal`)).toEqual([
      'application.json',
    ]);
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion Bookmark`]);
  });

  it('is told by the problems of the read, and the folder is not owned', () => {
    const result = split([
      {
        ...oidc,
        problems: [{ kind: 'unreadable', message: 'the script is gone' }],
      },
    ]);

    expect(failures(result)).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Zion Portal',
        message: 'the script is gone',
      },
    ]);
    expect(filesOf(result, `${ALPHA}/Zion Portal`)).toHaveLength(2);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it.each([
    [
      'OAuth2 client',
      { ...oidc, client: { ...oidc.client, _id: 'another' } },
      'oauth2-client.json',
    ],
    [
      'SAML identity provider',
      { ...sso, identityProvider: sso.serviceProvider },
      'saml/idp.json',
    ],
    [
      'connector',
      {
        ...hr,
        connector: { ...hr.connector, _id: 'provisioner.openicf/another' },
      },
      'connector.json',
    ],
  ])(
    'does not write an %s that is not the one the record names',
    (words, content, file) => {
      const result = split([content]);
      const [found] = failures(result);

      expect(found).toMatchObject({
        kind: 'refused',
        id: `alpha/${content.record.name}`,
      });
      expect(found.message).toContain(words);
      expect(result.fileSet.files.map(({ path }) => path)).not.toContain(
        `${ALPHA}/${content.record.name}/${file}`
      );
      expect(result.fileSet.ownedFolders).toEqual([]);
    }
  );

  it('does not write a connector whose id is not the one named, although the definitions hold the named one', () => {
    const result = split(
      [
        {
          ...hr,
          connector: { ...hr.connector, _id: 'provisioner.openicf/another' },
        },
      ],
      { connectorDefinitions: [hr.connector] }
    );

    expect(failures(result)).toEqual([
      {
        kind: 'refused',
        id: 'alpha/Zion HR',
        message: 'connector: it is not the one that connectorId names',
      },
    ]);
    expect(result.fileSet.files.map(({ path }) => path)).not.toContain(
      `${ALPHA}/Zion HR/connector.json`
    );
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('writes the legacy mapping of a name that both stores have, and says that the other is left out', () => {
    const [legacy, fresh] = hr.mappings as any[];
    const twin = { ...fresh, name: legacy.name, _id: `mapping/${legacy.name}` };

    const result = split([{ ...hr, mappings: [legacy, fresh, twin] }]);

    expect(failures(result)).toEqual([
      {
        kind: 'refused',
        id: 'alpha/Zion HR',
        message:
          'mappings: a mapping of the sync configuration has the same name: it is written, and the mapping configuration is not',
      },
    ]);
    expect(
      JSON.parse(
        textsOf(result)[
          `${ALPHA}/Zion HR/mappings/${legacy.name}/${legacy.name}.json`
        ]
      )
    ).not.toHaveProperty('_id');
    expect(result.fileSet.ownedFolders).toEqual([]);
  });

  it('keeps the first of two applications whose folders are one, and owns the folder of neither', () => {
    const result = split([
      { record: record('Zion') },
      { record: record('zion') },
      { record: record('Matrix') },
    ]);

    expect(failures(result)).toEqual([
      {
        kind: 'collision',
        id: 'alpha/zion',
        firstId: 'alpha/Zion',
        message: 'another application has the same folder name',
      },
    ]);
    expect(filesOf(result, `${ALPHA}/Zion`)).toEqual(['application.json']);
    expect(filesOf(result, `${ALPHA}/zion`)).toEqual([]);
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Matrix`]);
    // the same one is first whatever order the tenant answered in
    expect(
      split([
        { record: record('Matrix') },
        { record: record('zion') },
        { record: record('Zion') },
      ])
    ).toEqual(result);
  });

  it('shortens a name that does not fit, with the checksum of the complete name', () => {
    const result = split([
      { record: record(`${'a'.repeat(300)}b`) },
      { record: record(`${'a'.repeat(300)}c`) },
    ]);

    const folders = result.fileSet.files.map(({ path }) => path.split('/')[3]);
    expect(new Set(folders).size).toBe(2);
    for (const folder of folders) {
      expect(Buffer.byteLength(folder)).toBeLessThanOrEqual(255);
      expect(folder).toMatch(/^a+~[0-9a-f]{8}$/);
    }
    expect(failures(result)).toEqual([]);
  });

  it.each(['.', '..', 'matrix\ud800'])(
    'refuses a name that no folder can have: %j',
    (name) => {
      const result = split([{ record: record(name) }]);

      expect(result.fileSet.files).toEqual([]);
      expect(failures(result)).toMatchObject([{ kind: 'refused' }]);
    }
  );

  it('writes a name with a slash as a folder name with an underscore', () => {
    const result = split([{ record: record('zion/portal') }]);

    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${ALPHA}/zion_portal/application.json`,
    ]);
  });

  it('refuses a realm that is not a name, and the later of two realms that are one on a file system that ignores case', () => {
    const contents = [{ record: record('Zion') }];

    const result = splitApplicationsConfig({
      applications: { '..': contents, alpha: contents, Alpha: contents },
    });

    expect(failures(result)).toMatchObject([
      { kind: 'refused', id: '..' },
      { kind: 'collision', id: 'Alpha', firstId: 'alpha' },
    ]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${ALPHA}/Zion/application.json`,
    ]);
  });

  it('owns no folder of a realm when the read was narrowed', () => {
    const result = split([{ record: record('Zion') }], { partial: true });

    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Zion`]);
  });

  it('owns the folder of the applications of a realm that has none', () => {
    expect(split([]).fileSet.ownedFolders).toEqual([ALPHA]);
  });
});

describe('a record that is not plain data or names an id that no request can have', () => {
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };
  const getter = (name: string) =>
    Object.defineProperty({} as Record<string, unknown>, name, {
      enumerable: true,
      get: () => {
        throw new Error('sample getter');
      },
    });

  it.each([
    ['is a revoked proxy', revoked()],
    ['has a getter for a name', getter('name')],
    [
      'has a getter for the ids',
      Object.defineProperty({ name: 'Zion' }, 'ssoEntities', {
        enumerable: true,
        get: () => {
          throw new Error('sample getter');
        },
      }),
    ],
    [
      'has a sparse list of mapping names',
      // eslint-disable-next-line no-sparse-arrays
      { name: 'Zion', mappingNames: ['a', , 'b'] },
    ],
    ['has mapping names that are a text', { name: 'Zion', mappingNames: 'ab' }],
    ['has mapping names with a number', { name: 'Zion', mappingNames: [1] }],
    ['has a mapping name of two dots', { name: 'Zion', mappingNames: ['..'] }],
    ['has ssoEntities that are a list', { name: 'Zion', ssoEntities: [] }],
    ['has a connector with a slash', { name: 'Zion', connectorId: 'a/b' }],
    ['has a connector of two dots', { name: 'Zion', connectorId: '..' }],
    ['has a connector placeholder', { name: 'Zion', connectorId: '${x}' }],
    [
      'has a client id that leaves its route',
      { name: 'Zion', ssoEntities: { oidcId: '../x' } },
    ],
    [
      'has a client id with a control character',
      { name: 'Zion', ssoEntities: { oidcId: 'a\u0001' } },
    ],
    [
      'has a client id that is no text',
      { name: 'Zion', ssoEntities: { oidcId: 7 } },
    ],
    [
      'has an entity id with a control character',
      { name: 'Zion', ssoEntities: { idpPrivateId: b64('urn:\u0001') } },
    ],
    [
      'has an entity id with a placeholder',
      { name: 'Zion', ssoEntities: { idpPrivateId: b64('urn:${x}') } },
    ],
  ])('has no files, and is told: %s', (_what, hostile) => {
    const result = split([{ record: hostile }, { record: record('Matrix') }]);

    expect(failures(result)).toMatchObject([{ kind: 'refused' }]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${ALPHA}/Matrix/application.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([`${ALPHA}/Matrix`]);
  });

  it('is not changed by members that only the prototype holds', () => {
    (Object.prototype as Record<string, unknown>).oidcId = '../x';

    const result = split([{ record: record('Zion', { ssoEntities: {} }) }]);

    expect(failures(result)).toEqual([]);
  });

  it('tells of what was read as a whole that cannot be read, and reads the other applications', () => {
    const result = split([revoked(), { record: record('Matrix') }]);

    expect(failures(result)).toMatchObject([{ kind: 'refused' }]);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${ALPHA}/Matrix/application.json`,
    ]);
  });

  it.each([
    [
      'the client is read through a getter',
      Object.defineProperty(
        { record: record('Zion', { ssoEntities: { oidcId: 'zion' } }) },
        'client',
        {
          enumerable: true,
          get: () => {
            throw new Error('sample getter');
          },
        }
      ),
    ],
    [
      'the client is a revoked proxy',
      {
        record: record('Zion', { ssoEntities: { oidcId: 'zion' } }),
        client: revoked(),
      },
    ],
    [
      'the connector has a list with a hole',
      {
        record: record('Zion', { connectorId: 'zion' }),
        connector: {
          _id: 'provisioner.openicf/zion',
          // eslint-disable-next-line no-sparse-arrays
          list: [1, , 2],
        },
      },
    ],
    [
      'the mappings are a text',
      {
        record: record('Zion', { mappingNames: ['zion'] }),
        mappings: 'zion',
      },
    ],
  ])('writes the record, and tells of the rest: %s', (_what, content) => {
    const result = split([content]);

    expect(failures(result).length).toBeGreaterThan(0);
    expect(result.fileSet.files.map(({ path }) => path)).toEqual([
      `${ALPHA}/Zion/application.json`,
    ]);
    expect(result.fileSet.ownedFolders).toEqual([]);
  });
});

describe('the pull of the applications', () => {
  it('gives the files of the golden folder from what the tenant answers, byte for byte', async () => {
    const tenant = routedTenant(readRoutes());

    const result = await pullApplicationsConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, APPLICATIONS_GOLDEN)).toEqual([]);
    expect(failures(result)).toEqual([]);
  });

  it('writes no secret into a file or a finding', async () => {
    const tenant = routedTenant(readRoutes());

    const everything = everythingIn(
      await pullApplicationsConfig({ state: tenant.state })
    );

    for (const secret of SAMPLE_SECRETS) {
      expect(everything).not.toContain(secret);
    }
  });

  it('reads the list, the record, the references and each object that is owned, and sends no write', async () => {
    const [, , hr] = sampleInput().applications.alpha;
    const tenant = tenantOf([hr]);

    await pullApplicationsConfig({ realm: 'alpha', state: tenant.state });

    expect(tenant.seen().map((line) => line.replace(/\?.*/, ''))).toEqual([
      'GET /openidm/managed/alpha_application',
      `GET /openidm/managed/alpha_application/${(hr.record as any)._id}`,
      // the references of the application
      'GET /openidm/config/provisioner.openicf/zionhr',
      'GET /openidm/config/sync',
      'GET /openidm/config',
      // the objects that it owns: every connector definition is read, so that the references have the names of their own pull
      'GET /openidm/config',
      'GET /openidm/config/sync',
      'GET /openidm/config',
    ]);
  });

  it('reads the connectors, the mappings and a script once for the applications that name them', async () => {
    const [oidc, , hr] = sampleInput().applications.alpha as any[];
    const tenant = tenantOf([
      oidc,
      {
        ...oidc,
        record: { ...oidc.record, _id: 'second', name: 'Zion Portal 2' },
      },
      hr,
      { ...hr, record: { ...hr.record, _id: 'fourth', name: 'Zion HR 2' } },
    ]);

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    const count = (route: string) =>
      tenant.seen().filter((line) => line === route).length;
    // one read by the references of each of the two applications, and one list of the scripts for what they share
    expect(count(SCRIPT('alpha', sampleInput().scripts.alpha[0]._id))).toBe(2);
    expect(count(SCRIPTS('alpha'))).toBe(1);
    expect(count(CONNECTOR('zionhr'))).toBe(2);
    expect(count(CONNECTORS)).toBe(1);
    expect(count(SYNC)).toBe(3);
    expect(failures(result)).toEqual([]);
    const texts = textsOf(result);
    expect(texts[`${ALPHA}/Zion HR 2/connector.json`]).toBe(
      texts[`${ALPHA}/Zion HR/connector.json`]
    );
  });

  it('names the references of a connector as the pull of the connector definitions does, whatever is selected', async () => {
    // the two names give the same words, so the later one in the order of the ids has a checksum
    const definitions = ['a-b', 'a.b'].map((name) => ({
      _id: `provisioner.openicf/${name}`,
      configurationProperties: { password: 'sample-held-value' },
    }));
    const named = {
      record: record('Zion', { connectorId: 'a.b' }),
      connector: definitions[1],
    };
    const tenant = tenantOf([named], {
      [CONNECTORS]: listAnswer(...definitions),
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      select: { name: 'Zion' },
      state: tenant.state,
    });

    const [, later] =
      splitConnectorDefinitionsConfig(definitions).fileSet.files;
    expect(textsOf(result)[`${ALPHA}/Zion/connector.json`]).toBe(later.content);
    expect(later.content).toMatch(
      /&\{esv\.connector\.a\.b\.password\.[0-9a-f]{8}\}/
    );
    expect(failures(result)).toEqual([]);
  });

  it('sends no request for the root realm of a Cloud deployment', async () => {
    const tenant = routedTenant(readRoutes());

    const result = await pullApplicationsConfig({
      realm: '/',
      state: tenant.state,
    });

    expect(tenant.seen()).toEqual([]);
    expect(result.findings).toMatchObject([{ kind: 'notice', id: 'root' }]);
  });

  it('tells of a list of realms that cannot be read, and owns nothing', async () => {
    const tenant = routedTenant({});

    const result = await pullApplicationsConfig({ state: tenant.state });

    expect(result.findings).toMatchObject([
      { kind: 'unreadable', id: 'realms' },
    ]);
    expect(result.fileSet).toEqual({ files: [], ownedFolders: [] });
  });

  it('tells of a realm whose applications cannot be read, and pulls the others', async () => {
    const tenant = routedTenant({
      ...readRoutes(),
      [APPLICATIONS('alpha')]: { status: 500, data: { message: 'sample' } },
    });

    const result = await pullApplicationsConfig({ state: tenant.state });

    expect(failures(result)).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha',
        message: 'the realm could not be read (HTTP 500)',
      },
    ]);
    expect(result.fileSet.ownedFolders).toEqual(['realms/bravo/applications']);
  });

  it.each([
    [
      'an application',
      APPLICATION('alpha', '11111111-1111-4111-8111-111111111111'),
      'Zion Portal',
    ],
    ['an OAuth2 client', CLIENT('alpha', 'zion-portal'), 'Zion Portal'],
    ['the list of providers', STUBS('alpha'), 'Matrix SSO'],
    ['the query of a provider', STUB_QUERY('alpha'), 'Matrix SSO'],
    [
      'the metadata of a provider',
      METADATA('alpha', 'urn:matrix:sp'),
      'Matrix SSO',
    ],
    [
      'a provider',
      PROVIDER('alpha', 'hosted', 'https://matrix.example.com/saml2'),
      'Matrix SSO',
    ],
    ['the list of circles of trust', CIRCLES('alpha'), 'Matrix SSO'],
    ['the list of scripts', SCRIPTS('alpha'), 'Zion Portal'],
    ['a connector', CONNECTOR('zionhr'), 'Zion HR'],
    ['the connector definitions', CONNECTORS, 'Zion HR'],
    ['the mappings', SYNC, 'Zion HR'],
    [
      'a script',
      SCRIPT('alpha', 'a1000000-0000-4000-8000-000000000001'),
      'Zion Portal',
    ],
  ])(
    'writes the rest, tells of it and does not own the folder when %s cannot be read',
    async (_what, route, name) => {
      const tenant = routedTenant({
        ...readRoutes(),
        [route]: {
          status: 500,
          data: { message: 'sample-answer-with-sample-sae-value' },
        },
      });

      const result = await pullApplicationsConfig({
        realm: 'alpha',
        state: tenant.state,
      });

      const found = failures(result).filter(({ id }) => id === `alpha/${name}`);
      expect(found.length).toBeGreaterThan(0);
      expect(result.fileSet.files.map(({ path }) => path)).toContain(
        `${ALPHA}/${name}/application.json`
      );
      expect(result.fileSet.ownedFolders).not.toContain(`${ALPHA}/${name}`);
      expect(result.fileSet.ownedFolders).not.toContain(ALPHA);
      expect(everythingIn(result)).not.toContain('sample-answer');
    }
  );

  it('sends no request for an object that does not exist, and says what names it', async () => {
    const [oidc] = sampleInput().applications.alpha as any[];
    const tenant = tenantOf([oidc], {
      [CLIENT('alpha', 'zion-portal')]: { status: 404 },
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(failures(result)).toEqual([
      {
        kind: 'unreadable',
        id: 'alpha/Zion Portal',
        message:
          "the OAuth2 client 'zion-portal' that ssoEntities.oidcId names does not exist",
      },
    ]);
    expect(
      tenant.seen().filter((line) => line === CLIENT('alpha', 'zion-portal'))
    ).toHaveLength(1);
  });

  it('sends no request for the objects of a record that is refused', async () => {
    const [oidc] = sampleInput().applications.alpha as any[];
    const tenant = tenantOf([
      {
        ...oidc,
        record: { ...oidc.record, ssoEntities: { oidcId: '../x' } },
      },
    ]);

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toHaveLength(1);
    expect(failures(result)).toMatchObject([
      { kind: 'refused', id: 'alpha/Zion Portal' },
    ]);
    expect(result.fileSet.files).toEqual([]);
  });

  it('sends no request for an application whose id is not one name', async () => {
    const [oidc] = sampleInput().applications.alpha as any[];
    const tenant = tenantOf([
      { ...oidc, record: { ...oidc.record, _id: '../x' } },
    ]);

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen()).toHaveLength(1);
    expect(failures(result)).toMatchObject([{ kind: 'refused' }]);
  });

  const scriptedClient = (
    scripts: any[]
  ): [ApplicationContents, Record<string, Route>] => {
    const [oidc] = sampleInput().applications.alpha as any[];
    return [
      {
        ...oidc,
        client: {
          ...oidc.client,
          overrideOAuth2ClientConfig: {
            validateScopeScript: scripts[0]._id,
          },
        },
      },
      {
        [SCRIPTS('alpha')]: listAnswer(...scripts),
        ...Object.fromEntries(
          scripts.map((script) => [
            SCRIPT('alpha', script._id),
            { data: script },
          ])
        ),
      },
    ];
  };

  const script = (id: string, more: Record<string, unknown> = {}) => ({
    ...sampleInput().scripts.alpha[0],
    _id: id,
    name: `Zion ${id}`,
    ...more,
  });

  it('writes a library script that a script of the client requires, and no default script', async () => {
    const main = script('main', {
      script: Buffer.from("require('zion-library');").toString('base64'),
    });
    const [content, routes] = scriptedClient([main]);
    const library = script('library', { name: 'zion-library' });
    const tenant = tenantOf([content], {
      ...routes,
      [SCRIPTS('alpha')]: listAnswer(main, library),
      [`GET /am/json/realms/root/realms/alpha/scripts?*`]: {
        data: { result: [library], resultCount: 1 },
      },
      [SCRIPT('alpha', 'library')]: { data: library },
    });

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(failures(result)).toEqual([]);
    expect(
      result.fileSet.files
        .map(({ path }) => path)
        .filter((path) => path.includes('/scripts-config/'))
    ).toEqual([
      'realms/alpha/scripts/scripts-config/library.json',
      'realms/alpha/scripts/scripts-config/main.json',
    ]);

    const [other, ofDefault] = scriptedClient([
      script('standard', { default: true }),
    ]);
    const second = tenantOf([other], ofDefault);
    const without = await pullApplicationsConfig({
      realm: 'alpha',
      state: second.state,
    });
    expect(without.fileSet.files.map(({ path }) => path)).not.toContain(
      'realms/alpha/scripts/scripts-config/standard.json'
    );
    expect(failures(without)).toEqual([]);
    expect(without.fileSet.ownedFolders).toEqual([ALPHA]);
  });

  it('sends no request for a script whose id is not one name, says so and writes no file for it', async () => {
    const [content, routes] = scriptedClient([script('a/b')]);
    const tenant = tenantOf([content], routes);

    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });

    expect(tenant.seen().filter((line) => line.includes('/scripts/a'))).toEqual(
      []
    );
    expect(failures(result)).toEqual([
      {
        kind: 'refused',
        id: `alpha/${(content.record as { name: string }).name}`,
        message:
          "the script 'a/b' that overrideOAuth2ClientConfig.validateScopeScript names is not one name that a request can have",
      },
    ]);
    expect(
      result.fileSet.files.filter(({ path }) => path.includes('/scripts/'))
    ).toEqual([]);
  });

  it('does not tell of the glossary, request forms and request types of governance, which are not pulled', async () => {
    const tenant = routedTenant(readRoutes(), {
      scope: 'fr:am:* fr:idm:* fr:iga:*',
    });
    tenant.state.setIsIGA(true);

    const result = await pullApplicationsConfig({ state: tenant.state });

    expect(
      tenant.seen().some((line) => line.includes('/iga/governance/'))
    ).toBe(true);
    expect(failures(result)).toEqual([]);
    expect(goldenDifferences(result.fileSet, APPLICATIONS_GOLDEN)).toEqual([]);
  });

  it('does not change the realm of the state', async () => {
    const tenant = routedTenant(readRoutes());
    tenant.state.setRealm('charlie');

    await pullApplicationsConfig({ state: tenant.state });

    expect(tenant.state.getRealm()).toBe('charlie');
  });

  it('is what the facade offers', async () => {
    const tenant = routedTenant(readRoutes());

    const result = await facadeOf(tenant).app.pullApplicationsConfig('alpha', {
      name: 'Zion Portal',
    });

    expect(filesOf(result, `${ALPHA}/Zion Portal`)).toEqual([
      'application.json',
      'oauth2-client.json',
    ]);
  });
});

describe('the OAuth2 client of an application that uses no secret', () => {
  const keyed = (tokenEndpointAuthMethod: unknown) => ({
    advancedOAuth2ClientConfig: { tokenEndpointAuthMethod },
  });
  const application = (client: Record<string, unknown>) => ({
    record: record('Zion', { ssoEntities: { oidcId: 'zion' } }),
    client: confidential('zion', client),
  });
  const passwordOf = (result: PullResult) =>
    JSON.parse(textsOf(result)[`${ALPHA}/Zion/oauth2-client.json`])
      .userpassword;
  const inGroup = {
    coreOAuth2ClientConfig: {
      agentgroup: 'keys',
      clientType: { inherited: true, value: 'Confidential' },
    },
    ...keyed({ inherited: true, value: 'private_key_jwt' }),
  };
  const group = {
    _id: 'keys',
    _type: { _id: 'OAuth2Client' },
    ...keyed('private_key_jwt'),
  };
  const VARIABLE = '${APP_ALPHA_ZION_CLIENT_SECRET}';

  it('has no variable for a secret, unless it signs with the secret', () => {
    expect(
      passwordOf(split([application(keyed('private_key_jwt'))]))
    ).toBeUndefined();
    expect(
      passwordOf(
        split([
          application({
            ...keyed('private_key_jwt'),
            signEncOAuth2ClientConfig: { idTokenSignedResponseAlg: 'HS256' },
          }),
        ])
      )
    ).toBe(VARIABLE);
  });

  it('is told the agent group of the client, and keeps the variable without it', () => {
    expect(passwordOf(split([application(inGroup)]))).toBe(VARIABLE);
    expect(
      passwordOf(split([{ ...application(inGroup), clientGroup: group }]))
    ).toBeUndefined();
  });

  const GROUPS = `POST ${amRealm('alpha')}/realm-config/agents/groups?_action=nextdescendents`;
  const pullOf = async (answer: Route) => {
    const tenant = tenantOf([application(inGroup)], { [GROUPS]: answer });
    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });
    return { tenant, result };
  };

  it('is pulled with the agent group that it names, which decides', async () => {
    const { tenant, result } = await pullOf({ data: { result: [group] } });

    expect(tenant.seen().filter((line) => line === GROUPS)).toHaveLength(1);
    expect(passwordOf(result)).toBeUndefined();
    expect(failures(result)).toEqual([]);
  });

  it('keeps the variable when the agent groups cannot be read, and says so', async () => {
    const { result } = await pullOf({
      status: 500,
      data: { code: 500, message: 'no' },
    });

    expect(passwordOf(result)).toBe(VARIABLE);
    expect(failures(result)).toEqual([]);
    expect(result.findings).toContainEqual({
      kind: 'notice',
      id: 'alpha',
      message:
        'the agent groups of the realm could not be read (HTTP 500), so each confidential client that names one has a variable for a secret',
    });
  });
});

describe('the client of an application whose secret a secret label supplies', () => {
  const LABEL = 'am.applications.oauth2.client.zion.secret';
  const client = confidential('zion', {
    coreOAuth2ClientConfig: {
      clientType: { inherited: false, value: 'Confidential' },
      secretLabelIdentifier: { inherited: false, value: 'zion' },
    },
    advancedOAuth2ClientConfig: {
      tokenEndpointAuthMethod: 'client_secret_basic',
    },
  });
  const application = {
    record: record('Zion', { ssoEntities: { oidcId: 'zion' } }),
    client,
  };
  const fileOfClient = (result: PullResult) =>
    JSON.parse(textsOf(result)[`${ALPHA}/Zion/oauth2-client.json`]);
  const STORE = `${amRealm('alpha')}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV`;
  const pullWith = async (...labels: string[]) => {
    const tenant = tenantOf([application], {
      [`GET ${STORE}`]: {
        data: {
          _id: 'ESV',
          _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
        },
      },
      [`GET ${STORE}/mappings?_queryFilter=true`]: listAnswer(
        ...labels.map((secretId) => ({ _id: secretId, secretId }))
      ),
    });
    return pullApplicationsConfig({ realm: 'alpha', state: tenant.state });
  };

  it('has no variable for a secret', () => {
    const result = split([application]);

    expect(fileOfClient(result)).not.toHaveProperty('userpassword');
    expect(failures(result)).toEqual([]);
  });

  it('is told of by the pull when no secret store of the realm maps its label, and not when one does', async () => {
    const unmapped = await pullWith();
    const mapped = await pullWith(LABEL);
    const notice = {
      kind: 'notice',
      id: 'alpha/Zion',
      message: `no secret store of the realm maps the secret label ${LABEL}: until one does, AM takes the password that the tenant holds for the client, and a new client has none`,
    };

    expect(fileOfClient(unmapped)).not.toHaveProperty('userpassword');
    expect(unmapped.findings).toContainEqual(notice);
    expect(mapped.findings).not.toContainEqual(notice);
  });
});

describe('a password of basic authentication of an application provider that a secret label supplies', () => {
  const LABEL =
    'am.applications.federation.entity.providers.saml2.zion.basicauth';
  const STORE = `${amRealm('alpha')}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV`;
  /**
   * The sample application with a single sign-on, whose hosted identity provider and remote service provider both name a label
   * and hold a password.
   */
  const application = (): ApplicationContents => {
    const [, sso] = sampleInput().applications.alpha as any[];
    const basicAuthentication = { enabled: true, password: 'sample-value' };
    sso.identityProvider.config.identityProvider.assertionContent = {
      basicAuthentication: { ...basicAuthentication },
      signingAndEncryption: {
        secretIdAndAlgorithms: { secretIdIdentifier: 'zion' },
      },
    };
    sso.serviceProvider.config.serviceProvider.assertionContent = {
      basicAuthentication: { ...basicAuthentication },
      secrets: { secretIdIdentifier: 'zion' },
    };
    return sso;
  };
  const pullWith = async (...labels: string[]) => {
    const tenant = tenantOf([application()], {
      [`GET ${STORE}`]: {
        data: {
          _id: 'ESV',
          _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
        },
      },
      [`GET ${STORE}/mappings?_queryFilter=true`]: listAnswer(
        ...labels.map((secretId) => ({ _id: secretId, secretId }))
      ),
    });
    const result = await pullApplicationsConfig({
      realm: 'alpha',
      state: tenant.state,
    });
    const authenticationOf = (file: string, role: string) => {
      const [path] = Object.keys(textsOf(result)).filter((name) =>
        name.endsWith(`/saml/${file}.json`)
      );
      return JSON.parse(textsOf(result)[path]).config[role].assertionContent
        .basicAuthentication;
    };
    return {
      result,
      hosted: authenticationOf('idp', 'identityProvider'),
      remote: authenticationOf('sp', 'serviceProvider'),
    };
  };
  const VARIABLE = /^\$\{SAML_PROVIDERS_ALPHA_[A-Z0-9_]+\}$/;

  it('is not written for the remote provider where the realm maps the label, and the hosted one keeps its variable', async () => {
    const mapped = await pullWith(LABEL);
    const unmapped = await pullWith();

    expect(mapped.remote).toEqual({ enabled: true });
    expect(mapped.hosted.password).toMatch(VARIABLE);
    expect(unmapped.remote.password).toMatch(VARIABLE);
    expect(everythingIn(mapped.result)).toContain(
      `the secret label ${LABEL}, which the realm maps, supplies it`
    );
    expect(everythingIn(mapped.result)).not.toContain('sample-value');
    expect(everythingIn(unmapped.result)).not.toContain('sample-value');
  });
});
