/**
 * Unit tests for the id that a `delete*` function puts into the path of a request.
 *
 * Run with:
 *
 *        npm run test:only src/ops/DeleteFunctions.requestPath
 *
 * A delete function that is given an id that is not one name (a slash, `..`, a query, an escape, a control character, a blank at
 * an end, ...) refuses it before it sends any request: no read, no delete. The error is a `FrodoError` whose message never holds
 * the id. A list of ids that the tenant gave is checked one by one: a refused id is one failed item and the others are tried.
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/0021-crudq-naming-for-facade-methods-and-pull-and-push-as-file-set-verbs.md
 * says what one name is (a safe segment); the rows that say it are shared with the test of `isRequestSegment`.
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request, so the real api layers and the real ops layers run
 * through the `frodo` facade, and nothing here needs a tenant or a recording.
 *
 * The test walks the facade: every function whose name starts with `delete` must have a row (an id that the function takes, each
 * hostile value), a test of the list that it deletes (BULK), a reason why it has no id in a request path (EXEMPT), or be listed
 * as PENDING, which is a function that this test does not cover yet. A function that is added to the facade without one of the
 * four fails the walk.
 */
import { jest } from '@jest/globals';
import {
  REQUEST_SEGMENT_ACCEPTED,
  REQUEST_SEGMENT_REFUSED,
} from '../test/requestPathRows';
import { isRequestSegment } from '../utils/RequestPathUtils';

type Call = { method: string; url: string };

const calls: Call[] = [];
/** what the fake answers, for the requests that a test cares about; undefined falls back to the default answer */
let script: ((call: Call) => { data: unknown } | undefined) | undefined;

function answer(call: Call): { data: unknown } {
  const scripted = script?.(call);
  if (scripted) return scripted;
  switch (call.method) {
    case 'POST':
      return { data: { result: [] } };
    case 'DELETE':
      return { data: { _id: 'deleted' } };
    default:
      return { data: {} };
  }
}

function generate() {
  const record =
    (method: string) =>
    async (url: string, body?: unknown): Promise<{ data: unknown }> => {
      const call = { method, url };
      calls.push(call);
      const scripted = script?.(call);
      if (scripted) return scripted;
      if (method === 'PUT') return { data: body };
      return answer(call);
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

jest.unstable_mockModule('../api/BaseApi', () => ({
  generateAmApi: generate,
  generateAmAuthApi: generate,
  generateOauth2Api: generate,
  generateIdmApi: generate,
  generateIdmSystemApi: generate,
  generateLogKeysApi: generate,
  generateLogApi: generate,
  generateEnvApi: generate,
  generateGovernanceApi: generate,
  generateWSFedApi: generate,
  generateReleaseApi: generate,
}));

const { default: FrodoLib } = await import('../lib/FrodoLib');
const { FrodoError } = await import('./FrodoError');
const { assertConfigEntityId, assertServiceId } =
  await import('./internal/RequestPathIds');

type Frodo = ReturnType<typeof FrodoLib>;

const HOST = 'https://openam-matrix.example.com/am';
const IDM = 'https://openam-matrix.example.com/openidm';
const AM_SERVICES = `${HOST}/json/realms/root/realms/alpha/realm-config/services`;
const frodo = FrodoLib({
  host: HOST,
  deploymentType: 'cloud',
  realm: 'alpha',
});

/** a text that no message may hold: it makes the id of a test one that can be looked for */
const MARK = 'zz-marker';

beforeEach(() => {
  calls.length = 0;
  script = undefined;
});

/** The ids of one name that no `delete*` function may send. Each is built around the marker, so that a message can be searched for it. */
const hostileSegments = [
  `${MARK}/x`,
  `${MARK}/`,
  `/${MARK}`,
  `../${MARK}`,
  `${MARK}/..`,
  `../managed/${MARK}`,
  `${MARK}\\x`,
  `..\\${MARK}`,
  `${MARK}?_action=x`,
  `${MARK}#f`,
  `${MARK}%2fx`,
  `%2e%2e${MARK}`,
  `${MARK}\u0000`,
  `${MARK}\t`,
  `${MARK}\n`,
  `${MARK}\u0085`,
  `${MARK}\u007f`,
  `${MARK} `,
  ` ${MARK}`,
  `${MARK} `,
  `${MARK}　`,
  `..;${MARK}`,
  `;${MARK}`,
  `.. ;${MARK}`,
  `${MARK}\ud800`,
];
/**
 * A value of the shared rows of the rule that says what one name is: it has to be one of the values that the rule refuses.
 * @param {string} value the value
 * @returns {string} the value
 */
function sharedRefusedRow(value: string): string {
  const row = REQUEST_SEGMENT_REFUSED.find(([refused]) => refused === value);
  if (!row) throw new Error(`not a row of the refused values of the rule`);
  return row[0];
}
/** What is refused whatever it is made of: values that are no name, so a marker cannot be built into them. */
const hostileBare = ['', '.', '..', ' ', '..;', ';'].map(sharedRefusedRow);
const hostileBareConfigEntities = [...hostileBare, '/', '//'];
/** The ids of a config entity: one name or two names joined by one slash, so `x/y` is good and a third segment is not. */
const hostileConfigEntities = [
  `${MARK}/a/b`,
  `${MARK}/a/`,
  `${MARK}//x`,
  `/${MARK}`,
  `${MARK}/`,
  `${MARK}/..`,
  `../${MARK}`,
  `../managed/${MARK}`,
  `${MARK}/ x`,
  `${MARK}/x `,
  `${MARK}/;x`,
  `${MARK}/x\u0000`,
  ...hostileSegments.filter((id) => !id.includes('/')),
];

/** The rows that a row of the walk is called with: one facade function that takes one id, and how it is called. */
type Row = {
  /** the path of the function on the facade */
  method: string;
  /** what makes the id refused: one name, or the id of a config entity */
  kind: 'segment' | 'configEntity';
  /** when a function has several rows: what is different */
  label?: string;
  /** ids of this function only that are refused too, each built around the marker (a message is searched for it) */
  extraHostile?: string[];
  /** ids of this function only that are refused too and cannot hold the marker */
  extraBare?: string[];
  call: (frodo: Frodo, id: string) => Promise<unknown>;
};

/** A service of a realm has no id with a slash, and a global service has only the form `federation/<name>`. */
const hostileRealmServices = [`federation/${MARK}`, `federation/common`];
const hostileGlobalServices = [
  `federation/${MARK}/b`,
  `federation/${MARK}/`,
  `federation//${MARK}`,
  `federation/../${MARK}`,
  `federation/${MARK}?x`,
  `federation/${MARK}#f`,
  `federation/${MARK}%2f`,
  `federation/${MARK}\u0000`,
  `federation/ ${MARK}`,
  `federation/${MARK} `,
  `federation/;${MARK}`,
  `federation\\${MARK}`,
  `other/${MARK}`,
  `Federation/${MARK}`,
  `/federation/${MARK}`,
  ` federation/${MARK}`,
  `federation/federation/${MARK}`,
];
const hostileGlobalServicesBare = [
  'federation/..',
  'federation/.',
  'federation/',
  'federation//',
  'federation/ ',
];

const ROWS: Row[] = [
  {
    method: 'service.deleteFullService',
    kind: 'segment',
    extraHostile: hostileRealmServices.filter((id) => id.includes(MARK)),
    extraBare: hostileRealmServices.filter((id) => !id.includes(MARK)),
    call: (f, id) => f.service.deleteFullService(id),
  },
  {
    method: 'service.deleteFullService',
    kind: 'segment',
    label: 'global',
    extraHostile: hostileGlobalServices,
    extraBare: hostileGlobalServicesBare,
    call: (f, id) => f.service.deleteFullService(id, true),
  },
  {
    method: 'service.deleteServiceNextDescendent',
    kind: 'segment',
    extraHostile: hostileRealmServices.filter((id) => id.includes(MARK)),
    extraBare: hostileRealmServices.filter((id) => !id.includes(MARK)),
    call: (f, id) => f.service.deleteServiceNextDescendent(id, 'child'),
  },
  {
    method: 'service.deleteServiceNextDescendent',
    kind: 'segment',
    label: 'global',
    extraHostile: hostileGlobalServices,
    extraBare: hostileGlobalServicesBare,
    call: (f, id) => f.service.deleteServiceNextDescendent(id, 'child', true),
  },
  {
    method: 'service.deleteServiceNextDescendents',
    kind: 'segment',
    extraHostile: hostileRealmServices.filter((id) => id.includes(MARK)),
    extraBare: hostileRealmServices.filter((id) => !id.includes(MARK)),
    call: (f, id) => f.service.deleteServiceNextDescendents(id),
  },
  {
    method: 'service.deleteServiceNextDescendents',
    kind: 'segment',
    label: 'global',
    extraHostile: hostileGlobalServices,
    extraBare: hostileGlobalServicesBare,
    call: (f, id) => f.service.deleteServiceNextDescendents(id, true),
  },
  {
    method: 'idm.connector.deleteConnector',
    kind: 'segment',
    call: (f, id) => f.idm.connector.deleteConnector(id),
  },
  {
    method: 'idm.connector.deleteConnector',
    kind: 'segment',
    label: 'deep',
    call: (f, id) => f.idm.connector.deleteConnector(id, true),
  },
  {
    method: 'email.template.deleteEmailTemplate',
    kind: 'segment',
    call: (f, id) => f.email.template.deleteEmailTemplate(id),
  },
  {
    // the id of a new-style mapping is the prefix and the name
    method: 'idm.mapping.deleteMapping',
    kind: 'segment',
    call: (f, id) => f.idm.mapping.deleteMapping(`mapping/${id}`),
  },
  {
    method: 'idm.config.deleteConfigEntity',
    kind: 'configEntity',
    call: (f, id) => f.idm.config.deleteConfigEntity(id),
  },
];

const rowName = (row: Row) =>
  row.label ? `${row.method} (${row.label})` : row.method;

/** The lists that a test of the items covers: the function, and a test of it that runs (see the last test of this file). */
const BULK = [
  'service.deleteFullServices',
  'idm.connector.deleteConnectors',
  'email.template.deleteEmailTemplates',
  'idm.mapping.deleteMappings',
  'idm.config.deleteConfigEntities',
  'idm.config.deleteConfigEntitiesByType',
];
const bulkExercised = new Set<string>();

/** Functions that have no id in the path of a request, and why. */
const EXEMPT: Record<string, string> = {
  'theme.deleteTheme':
    'the whole ui/themerealm entity is read and rewritten: no id goes into a path',
  'theme.deleteThemeByName':
    'the whole ui/themerealm entity is read and rewritten: no id goes into a path',
  'theme.deleteThemes':
    'the whole ui/themerealm entity is read and rewritten: no id goes into a path',
  'idm.staticUserMapping.deleteStaticUserMapping':
    'the static user mapping is changed in memory',
  'oauth2oidc.provider.deleteOAuth2Provider':
    'the provider of a realm has no id in the path',
  'idm.remoteProxy.deleteRemoteProxy':
    'a remote proxy name has a stricter whitelist of its own (validateRemoteProxyName)',
  'idm.remoteProxy.deleteRemoteProxies':
    'a remote proxy name has a stricter whitelist of its own (validateRemoteProxyName)',
  'oauth2oidc.cimd.deleteCIMDProfile':
    'the id of a CIMD profile is a URL, which has its own check and which the api layer encodes',
  'oauth2oidc.cimd.deleteCIMDProfiles':
    'the id of a CIMD profile is a URL, which has its own check and which the api layer encodes',
  'conn.deleteConnectionProfile': 'a connection profile is a local file entry',
  'conn.deleteConnectionProfileAlias':
    'a connection profile is a local file entry',
  'cache.deleteHost': 'the token cache is a local file',
  'utils.json.deleteDeepByKey': 'a helper of an object, no request',
};

/** Facade functions that this test does not cover yet. A function leaves this list when it gets a row, a test of its list, or an exemption. */
const PENDING: string[] = [
  'agent.deleteAgents',
  'agent.deleteAgent',
  'agent.deleteIdentityGatewayAgents',
  'agent.deleteIdentityGatewayAgent',
  'agent.deleteJavaAgents',
  'agent.deleteJavaAgent',
  'agent.deleteWebAgents',
  'agent.deleteWebAgent',
  'agent.deleteAIAgents',
  'agent.deleteAIAgent',
  'app.deleteApplication',
  'app.deleteApplicationByName',
  'app.deleteApplications',
  'app.deleteApplicationOwnedObjects',
  'app.deleteApplicationOwnedObjectsById',
  'app.deleteApplicationOwnedObjectsByName',
  'authn.journey.deleteJourney',
  'authn.journey.deleteJourneys',
  'authn.node.deleteNode',
  'authn.node.deleteCustomNode',
  'authn.node.deleteCustomNodes',
  'authz.policy.deletePolicy',
  'authz.policySet.deletePolicySet',
  'authz.resourceType.deleteResourceType',
  'authz.resourceType.deleteResourceTypeByName',
  'cloud.adminFed.deleteAdminFederationProvider',
  'cloud.env.cert.deleteCertificate',
  'cloud.env.cert.deleteCertificates',
  'cloud.env.csr.deleteCSR',
  'cloud.env.csr.deleteCSRs',
  'cloud.iga.certificationTemplate.deleteCertificationTemplate',
  'cloud.iga.certificationTemplate.deleteCertificationTemplateByName',
  'cloud.iga.certificationTemplate.deleteCertificationTemplates',
  'cloud.iga.event.deleteEvent',
  'cloud.iga.event.deleteEventByName',
  'cloud.iga.event.deleteEvents',
  'cloud.iga.glossary.deleteGlossarySchema',
  'cloud.iga.glossary.deleteGlossarySchemaByNameAndObjectType',
  'cloud.iga.glossary.deleteGlossarySchemas',
  'cloud.iga.requestForm.deleteRequestForm',
  'cloud.iga.requestForm.deleteRequestFormByName',
  'cloud.iga.requestForm.deleteRequestForms',
  'cloud.iga.requestForm.deleteOrphanedRequestFormAssignments',
  'cloud.iga.requestType.deleteRequestType',
  'cloud.iga.requestType.deleteRequestTypeByName',
  'cloud.iga.requestType.deleteRequestTypes',
  'cloud.iga.workflow.deleteDraftWorkflow',
  'cloud.iga.workflow.deletePublishedWorkflow',
  'cloud.iga.workflow.deleteWorkflow',
  'cloud.iga.workflow.deleteWorkflows',
  'cloud.log.deleteLogApiKey',
  'cloud.log.deleteLogApiKeys',
  'cloud.secret.deleteSecret',
  'cloud.secret.deleteVersionOfSecret',
  'cloud.telemetry.deleteTelemetry',
  'cloud.variable.deleteVariable',
  'cloud.wsfed.deleteSigningKeyPairById',
  'cloud.wsfed.deleteSigningKeyPairCertificate',
  'cloud.wsfed.deleteIdpAdapterById',
  'idm.managed.deleteManagedObject',
  'idm.managed.deleteManagedObjects',
  'idm.managedSystem.deleteManagedSystemObject',
  'idm.managedSystem.deleteManagedSystemObjects',
  'idm.system.deleteSystemObject',
  'oauth2oidc.client.deleteOAuth2Clients',
  'oauth2oidc.client.deleteOAuth2Client',
  'oauth2oidc.external.deleteSocialIdentityProviders',
  'oauth2oidc.external.deleteSocialIdentityProvider',
  'oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuers',
  'oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer',
  'realm.deleteRealm',
  'realm.deleteRealmByName',
  'role.deleteInternalRole',
  'role.deleteInternalRoleByName',
  'role.deleteInternalRoles',
  'saml2.circlesOfTrust.deleteCircleOfTrust',
  'saml2.circlesOfTrust.deleteCirclesOfTrust',
  'saml2.entityProvider.deleteSaml2Provider',
  'saml2.entityProvider.deleteSaml2Providers',
  'script.deleteScript',
  'script.deleteScriptByName',
  'script.deleteScripts',
  'secretStore.deleteSecretStore',
  'secretStore.deleteSecretStores',
  'secretStore.deleteSecretStoreMapping',
  'secretStore.deleteSecretStoreMappings',
];

/** What the id of a refusal looks like: the fixed sentence of the helper, which says what the id is and never holds it. */
const REFUSAL = /^The [a-z ]+ is not /;

/** The paths of the functions of the facade whose name starts with `delete`. */
function facadeDeletes(instance: unknown): string[] {
  const found: string[] = [];
  const seen = new Set<unknown>();
  const walk = (object: Record<string, unknown>, path: string[]) => {
    if (seen.has(object)) return;
    seen.add(object);
    for (const [key, value] of Object.entries(object)) {
      if (typeof value === 'function') {
        if (key.startsWith('delete')) found.push([...path, key].join('.'));
      } else if (value && typeof value === 'object' && key !== 'state') {
        walk(value as Record<string, unknown>, [...path, key]);
      }
    }
  };
  walk(instance as Record<string, unknown>, []);
  return found;
}

describe('the ids of the tests', () => {
  test('every hostile id is one that the rule refuses', () => {
    for (const id of [...hostileSegments, ...hostileBare]) {
      expect(isRequestSegment(id)).toBe(false);
    }
    for (const id of [...hostileConfigEntities, ...hostileBareConfigEntities]) {
      expect(() => assertConfigEntityId(id, 'id')).toThrow();
    }
    // the ids of one kind of service only: refused as the id of that kind of service
    for (const id of hostileRealmServices) {
      expect(() => assertServiceId(id, false, 'id')).toThrow();
    }
    for (const id of [...hostileGlobalServices, ...hostileGlobalServicesBare]) {
      expect(() => assertServiceId(id, true, 'id')).toThrow();
    }
  });
});

describe.each(ROWS.map((row) => [rowName(row), row] as const))(
  '%s refuses an id that is not one name, before any request',
  (_name, row) => {
    const ids = [
      ...{
        segment: hostileSegments,
        configEntity: hostileConfigEntities,
      }[row.kind],
      ...(row.extraHostile ?? []),
    ];
    const bare = [
      ...{
        segment: hostileBare,
        configEntity: hostileBareConfigEntities,
      }[row.kind],
      ...(row.extraBare ?? []),
    ];

    test.each(ids)('%j', async (id) => {
      const error = await row.call(frodo, id).then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

      expect(error).toBeInstanceOf(FrodoError);
      // not one request: no read of the object, no delete
      expect(calls).toEqual([]);
      // the message says what the id has to be and never holds it, nor does an error that it wraps
      expect(error.message).toMatch(REFUSAL);
      expect(error.message).not.toContain(MARK);
      expect(error.getCombinedMessage()).not.toContain(MARK);
      expect(error.code).toBeUndefined();
    });

    test.each(bare)('%j', async (id) => {
      const error = await row.call(frodo, id).then(
        () => undefined,
        (e: unknown) => e as InstanceType<typeof FrodoError>
      );

      expect(error).toBeInstanceOf(FrodoError);
      expect(calls).toEqual([]);
      expect(error.message).toMatch(REFUSAL);
    });
  }
);

describe('a refusal is an argument error, not an outcome', () => {
  test('deleteServiceNextDescendents does not call the result callback', async () => {
    const resultCallback = jest.fn();

    await expect(
      frodo.service.deleteServiceNextDescendents(
        `${MARK}/x`,
        false,
        resultCallback
      )
    ).rejects.toBeInstanceOf(FrodoError);

    expect(resultCallback).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  test('a mapping id that is neither `mapping/` nor `sync/` is refused as it was, and sends no request', async () => {
    for (const id of ['managed', '../managed', '', 'x/y']) {
      const error = await frodo.idm.mapping
        .deleteMapping(id)
        .catch((e: unknown) => e as InstanceType<typeof FrodoError>);
      expect(error).toBeInstanceOf(FrodoError);
      expect(calls).toEqual([]);
    }
  });

  test.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 7],
    ['an object', { _id: 'mapping/x' }],
    ['a list', ['mapping/x']],
  ])(
    'a mapping id that is %s is a FrodoError, as it was, and not a TypeError: nothing is requested',
    async (_what, id) => {
      const error = await frodo.idm.mapping
        .deleteMapping(id as never)
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(FrodoError);
      expect(error).not.toBeInstanceOf(TypeError);
      expect(calls).toEqual([]);
    }
  );

  test('a legacy mapping id is compared with the entries of the sync configuration in memory: it never reaches a path, so it is not refused', async () => {
    script = (call) =>
      call.method === 'GET' && call.url === `${IDM}/config/sync`
        ? { data: { _id: 'sync', mappings: [{ name: 'x' }] } }
        : undefined;

    // `sync/..` is looked up in the entries of the document: there is none of that name, so nothing is deleted
    const error = await frodo.idm.mapping
      .deleteMapping('sync/..')
      .catch((e: unknown) => e as InstanceType<typeof FrodoError>);

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.getCombinedMessage()).toContain('not found in sync.json');
    expect(calls).toEqual([{ method: 'GET', url: `${IDM}/config/sync` }]);
  });
});

describe('ids that are one name are sent, as they were', () => {
  test.each([
    ['managed', 'managed'],
    ['ui/configuration', 'ui/configuration'],
    ['ui.context/admin', 'ui.context/admin'],
    ['servletfilter/cors', 'servletfilter/cors'],
    ['emailTemplate/welcome', 'emailTemplate/welcome'],
    ['schedule/My Schedule', 'schedule/My Schedule'],
    ['uilocale/fr', 'uilocale/fr'],
    ['mapping/ABC:x', 'mapping/ABC:x'],
  ])('deleteConfigEntity(%j) deletes config/%s', async (id, path) => {
    await frodo.idm.config.deleteConfigEntity(id);

    expect(calls).toEqual([{ method: 'DELETE', url: `${IDM}/config/${path}` }]);
  });

  test('deleteEmailTemplate takes the name without the prefix', async () => {
    await frodo.email.template.deleteEmailTemplate('welcome');

    expect(calls).toEqual([
      { method: 'DELETE', url: `${IDM}/config/emailTemplate/welcome` },
    ]);
  });

  test('deleteEmailTemplate refuses an id with the prefix, which is not a name', async () => {
    await expect(
      frodo.email.template.deleteEmailTemplate('emailTemplate/welcome')
    ).rejects.toBeInstanceOf(FrodoError);
    expect(calls).toEqual([]);
  });

  test('deleteConnector takes the name without the prefix', async () => {
    await frodo.idm.connector.deleteConnector('ldap');

    expect(calls).toEqual([
      { method: 'DELETE', url: `${IDM}/config/provisioner.openicf/ldap` },
    ]);
  });

  test('deleteMapping deletes a new-style mapping by its id', async () => {
    await frodo.idm.mapping.deleteMapping('mapping/sysLdap_managedUser');

    expect(calls).toEqual([
      {
        method: 'DELETE',
        url: `${IDM}/config/mapping/sysLdap_managedUser`,
      },
    ]);
  });

  test.each(['SocialIdentityProviders', 'My Service', 'a:b', 'a;b'])(
    'deleteFullService(%j) reads the descendents, then deletes the service',
    async (id) => {
      await frodo.service.deleteFullService(id);

      expect(calls).toEqual([
        {
          method: 'POST',
          url: `${AM_SERVICES}/${id}?_action=nextdescendents`,
        },
        { method: 'DELETE', url: `${AM_SERVICES}/${id}` },
      ]);
    }
  );

  test('deleteServiceNextDescendent and deleteServiceNextDescendents read the descendents of a service whose id is one name', async () => {
    script = (call) =>
      call.method === 'POST'
        ? {
            data: {
              result: [{ _id: 'cors', _type: { _id: 'CorsConfiguration' } }],
            },
          }
        : undefined;

    await frodo.service.deleteServiceNextDescendent('CorsService', 'cors');
    await frodo.service.deleteServiceNextDescendents('CorsService');

    expect(calls.map(({ method }) => method)).toEqual([
      'POST',
      'DELETE',
      'POST',
      'DELETE',
    ]);
    expect(calls.every(({ url }) => url.includes('/CorsService'))).toBe(true);
  });
});

describe('the federation services of the global configuration have an id with one slash, and it is sent', () => {
  const GLOBAL = `${HOST}/json/global-config/services`;
  const FEDERATION = [
    'federation/common',
    'federation/multi',
    'federation/saml2soapbinding',
  ];

  test.each(FEDERATION)(
    'deleteFullService(%j, true) reads the descendents, then deletes the service',
    async (id) => {
      await frodo.service.deleteFullService(id, true);

      expect(calls).toEqual([
        { method: 'POST', url: `${GLOBAL}/${id}?_action=nextdescendents` },
        { method: 'DELETE', url: `${GLOBAL}/${id}` },
      ]);
    }
  );

  test('deleteServiceNextDescendent and deleteServiceNextDescendents read the descendents of a federation service', async () => {
    script = (call) =>
      call.method === 'POST'
        ? {
            data: {
              result: [{ _id: 'saml2', _type: { _id: 'type' } }],
            },
          }
        : undefined;

    await frodo.service.deleteServiceNextDescendent(
      'federation/common',
      'saml2',
      true
    );
    await frodo.service.deleteServiceNextDescendents('federation/multi', true);

    expect(calls.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `POST ${GLOBAL}/federation/common?_action=nextdescendents`,
      `DELETE ${GLOBAL}/federation/common/type/saml2`,
      `POST ${GLOBAL}/federation/multi?_action=nextdescendents`,
      `DELETE ${GLOBAL}/federation/multi/type/saml2`,
    ]);
  });

  test.each(FEDERATION)(
    'a service of a realm has no such id: %j is refused when it is not global, and nothing is requested',
    async (id) => {
      for (const run of [
        () => frodo.service.deleteFullService(id),
        () => frodo.service.deleteFullService(id, false),
        () => frodo.service.deleteServiceNextDescendent(id, 'child'),
        () => frodo.service.deleteServiceNextDescendents(id),
      ]) {
        await expect(run()).rejects.toBeInstanceOf(FrodoError);
      }
      expect(calls).toEqual([]);
    }
  );

  test('deleteFullServices on the global configuration deletes the federation services in the order of the list, and a listed id that is neither a name nor a federation id is one failed service', async () => {
    script = (call) =>
      call.method === 'POST' && call.url === `${GLOBAL}?_action=nextdescendents`
        ? {
            data: {
              result: [
                'logging',
                ...FEDERATION,
                `federation/${MARK}/x`,
                `${MARK}/x`,
                'baseurl',
              ].map((_id) => ({
                _id,
                _type: { _id, name: 'Service', collection: false },
              })),
            },
          }
        : undefined;

    const { error } = await outcome(() =>
      frodo.service.deleteFullServices(true)
    );

    expect(deletedUrls()).toEqual(
      ['logging', ...FEDERATION, 'baseurl'].map((id) => `${GLOBAL}/${id}`)
    );
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(error).toBeInstanceOf(FrodoError);
    // the two refused ones are two failed services, each with the refusal under it
    expect(error.originalErrors).toHaveLength(2);
    for (const failure of error.originalErrors as InstanceType<
      typeof FrodoError
    >[]) {
      expect(failure.originalErrors[0].message).toMatch(REFUSAL);
      expect(failure.originalErrors[0].message).not.toContain(MARK);
    }
  });
});

/**
 * Runs a function that deletes a list with a list of three ids, the second of them refused, and gives what it did.
 * @param {() => Promise<unknown>} run the call
 * @returns {Promise<unknown>} what the call resolved to, or the error it was rejected with
 */
const outcome = async (run: () => Promise<unknown>) =>
  run().then(
    (value) => ({ value, error: undefined as InstanceType<typeof FrodoError> }),
    (error: unknown) => ({
      value: undefined,
      error: error as InstanceType<typeof FrodoError>,
    })
  );

const deletedUrls = () =>
  calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url);

describe('a list of ids that the tenant gave: a refused id is one failed item, and no request is sent for it', () => {
  test('service.deleteFullServices', async () => {
    script = (call) =>
      call.method === 'POST' &&
      call.url.endsWith('/services?_action=nextdescendents')
        ? {
            data: {
              result: ['one', `${MARK}/x`, 'three'].map((_id) => ({
                _id,
                _type: { _id, name: 'Service', collection: false },
              })),
            },
          }
        : undefined;

    const { error } = await outcome(() => frodo.service.deleteFullServices());

    // the other two are deleted, in the order of the list, and nothing was requested for the refused one
    expect(deletedUrls()).toEqual([
      `${AM_SERVICES}/one`,
      `${AM_SERVICES}/three`,
    ]);
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.originalErrors).toHaveLength(1);
    // the item is named by the wrapper of the list, and the refusal under it does not hold the id
    const [failure] = error.originalErrors as InstanceType<typeof FrodoError>[];
    expect(failure.originalErrors).toHaveLength(1);
    expect(failure.originalErrors[0].message).toMatch(REFUSAL);
    expect(failure.originalErrors[0].message).not.toContain(MARK);
    bulkExercised.add('service.deleteFullServices');
  });

  test('idm.connector.deleteConnectors', async () => {
    script = (call) =>
      call.method === 'GET' && call.url.includes('_queryFilter')
        ? {
            data: {
              result: ['one', `${MARK}/x`, 'three'].map((name) => ({
                _id: `provisioner.openicf/${name}`,
              })),
            },
          }
        : undefined;

    const { error } = await outcome(() =>
      frodo.idm.connector.deleteConnectors()
    );

    expect(deletedUrls()).toEqual([
      `${IDM}/config/provisioner.openicf/one`,
      `${IDM}/config/provisioner.openicf/three`,
    ]);
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error deleting connectors');
    expect(error.originalErrors).toHaveLength(1);
    expect(error.originalErrors[0].message).toMatch(REFUSAL);
    expect(error.originalErrors[0].message).not.toContain(MARK);
    bulkExercised.add('idm.connector.deleteConnectors');
  });

  test('email.template.deleteEmailTemplates', async () => {
    script = (call) =>
      call.method === 'GET' && call.url.includes('_queryFilter')
        ? {
            data: {
              result: [
                { _id: 'emailTemplate/one' },
                { _id: `emailTemplate/${MARK}/x` },
                { _id: 'emailTemplate/three' },
              ],
            },
          }
        : undefined;

    const { error } = await outcome(() =>
      frodo.email.template.deleteEmailTemplates()
    );

    expect(deletedUrls()).toEqual([
      `${IDM}/config/emailTemplate/one`,
      `${IDM}/config/emailTemplate/three`,
    ]);
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe('Error deleting email templates');
    expect(error.originalErrors).toHaveLength(1);
    expect(error.originalErrors[0].message).toMatch(REFUSAL);
    expect(error.originalErrors[0].message).not.toContain(MARK);
    bulkExercised.add('email.template.deleteEmailTemplates');
  });

  describe('idm.mapping.deleteMappings', () => {
    /** the new-style mappings of the tenant: the mapping of the second name has an id with a slash, which a name must not have */
    const tenantWithOneBadMapping = () => {
      script = (call) => {
        if (call.method === 'GET' && call.url === `${IDM}/config/sync`) {
          return { data: { _id: 'sync', mappings: [] } };
        }
        if (call.method === 'GET' && call.url.includes('_queryFilter')) {
          return {
            data: {
              result: ['one', `${MARK}/x`, 'three'].map((name) => ({
                name,
                source: 'managed/user',
                target: `system/ldap/${name}`,
              })),
            },
          };
        }
        return undefined;
      };
    };

    test('with a result callback the callback hears of every mapping and nothing is thrown', async () => {
      tenantWithOneBadMapping();
      const resultCallback = jest.fn();

      const { value, error } = await outcome(() =>
        frodo.idm.mapping.deleteMappings(undefined, undefined, resultCallback)
      );

      expect(error).toBeUndefined();
      expect(deletedUrls()).toEqual([
        `${IDM}/config/mapping/one`,
        `${IDM}/config/mapping/three`,
      ]);
      expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
      expect(value).toHaveLength(2);
      // two deletes, and one error for the refused mapping
      const errors = resultCallback.mock.calls.filter(([e]) => !!e);
      expect(resultCallback).toHaveBeenCalledTimes(3);
      expect(errors).toHaveLength(1);
      // the item is named by the error of the list, and the refusal under it does not hold the id
      const failure = errors[0][0] as InstanceType<typeof FrodoError>;
      expect(failure.message).toContain(`mapping/${MARK}/x`);
      expect(failure.originalErrors).toHaveLength(1);
      expect(failure.originalErrors[0].message).toMatch(REFUSAL);
      expect(failure.originalErrors[0].message).not.toContain(MARK);
      bulkExercised.add('idm.mapping.deleteMappings');
    });

    test('without a callback every mapping is tried, then one error is thrown', async () => {
      tenantWithOneBadMapping();

      const { error } = await outcome(() => frodo.idm.mapping.deleteMappings());

      expect(deletedUrls()).toEqual([
        `${IDM}/config/mapping/one`,
        `${IDM}/config/mapping/three`,
      ]);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.message).toBe('Error deleting mappings');
      expect(error.originalErrors).toHaveLength(1);
    });
  });

  describe.each([
    [
      'idm.config.deleteConfigEntities',
      (callback?: () => void) =>
        frodo.idm.config.deleteConfigEntities(callback),
      (call: Call) =>
        call.method === 'GET' && call.url === `${IDM}/config`
          ? {
              data: {
                _id: '',
                configurations: ['one', `${MARK}/a/b`, 'three'].map((_id) => ({
                  _id,
                  pid: _id,
                  factoryPid: null,
                })),
              },
            }
          : undefined,
    ],
    [
      'idm.config.deleteConfigEntitiesByType',
      (callback?: () => void) =>
        frodo.idm.config.deleteConfigEntitiesByType('sample', callback),
      (call: Call) =>
        call.method === 'GET' && call.url.includes('_queryFilter')
          ? {
              data: {
                result: [
                  'sample/one',
                  `sample/${MARK}/a/b`,
                  'sample/three',
                ].map((_id) => ({ _id })),
              },
            }
          : undefined,
    ],
  ] as const)('%s', (method, run, tenant) => {
    test('with a result callback the other entities are deleted and the callback hears of the refusal once', async () => {
      script = tenant as typeof script;
      const resultCallback = jest.fn();

      const { error } = await outcome(() =>
        (run as (c?: unknown) => Promise<unknown>)(resultCallback)
      );

      expect(error).toBeUndefined();
      expect(
        deletedUrls().map((url) => url.slice(`${IDM}/config/`.length))
      ).toEqual(
        method.endsWith('ByType')
          ? ['sample/one', 'sample/three']
          : ['one', 'three']
      );
      expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
      const errors = resultCallback.mock.calls.filter(([e]) => !!e);
      expect(resultCallback).toHaveBeenCalledTimes(3);
      expect(errors).toHaveLength(1);
      const failure = errors[0][0] as InstanceType<typeof FrodoError>;
      expect(failure.originalErrors).toHaveLength(1);
      expect(failure.originalErrors[0].message).toMatch(REFUSAL);
      expect(failure.originalErrors[0].message).not.toContain(MARK);
      bulkExercised.add(method);
    });

    test('without a callback it stops at the first failed item, as it does for a request that failed: nothing is requested for the refused one', async () => {
      script = tenant as typeof script;

      const { error } = await outcome(() =>
        (run as (c?: unknown) => Promise<unknown>)()
      );

      expect(deletedUrls()).toHaveLength(1);
      expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.originalErrors[0].message).toMatch(REFUSAL);
      expect(error.originalErrors[0].message).not.toContain(MARK);
    });
  });
});

describe('the values that the rule accepts are sent', () => {
  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'deleteEmailTemplate(%j) sends one request for that template',
    async (id) => {
      await frodo.email.template.deleteEmailTemplate(id);

      expect(calls).toEqual([
        { method: 'DELETE', url: `${IDM}/config/emailTemplate/${id}` },
      ]);
    }
  );

  test.each(REQUEST_SEGMENT_ACCEPTED)(
    'deleteFullService(%j) reads the descendents and deletes the service',
    async (id) => {
      await frodo.service.deleteFullService(id);

      expect(calls.map(({ method }) => method)).toEqual(['POST', 'DELETE']);
    }
  );
});

describe('every delete function of the facade is accounted for', () => {
  const rowMethods = [...new Set(ROWS.map(({ method }) => method))];
  const lists = {
    'a row': rowMethods,
    'a test of its list': BULK,
    'an exemption': Object.keys(EXEMPT),
    'the list of functions not covered yet': PENDING,
  };

  test('every function whose name starts with `delete` has a row, a test of its list, an exemption or a place in the pending list', () => {
    const accounted = new Set(Object.values(lists).flat());

    const missing = facadeDeletes(frodo).filter((name) => !accounted.has(name));

    expect(missing).toEqual([]);
  });

  test('every name in those lists is a function of the facade', () => {
    const facade = new Set(facadeDeletes(frodo));

    const unknown = Object.values(lists)
      .flat()
      .filter((name) => !facade.has(name));

    expect(unknown).toEqual([]);
  });

  test('no function is in two of the lists', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [list, names] of Object.entries(lists)) {
      for (const name of names) {
        if (seen.has(name))
          twice.push(`${name}: ${seen.get(name)} and ${list}`);
        seen.set(name, list);
      }
    }

    expect(twice).toEqual([]);
  });
});

// this test stays last in the file: it checks which of the tests above ran
describe('the tests of the lists', () => {
  test('each function that is listed as covered by a test of its list had that test run', () => {
    expect([...bulkExercised].sort()).toEqual([...BULK].sort());
  });
});
