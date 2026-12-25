/**
 * Unit tests for how a delete writes an id into the path of its request: as the one name that it is (`encodePathName`). A `%` is
 * written as `%25`, so that `a%41` is not read as `aA`; a `/` is written as `%2F`, which the request path guard refuses on a
 * route that does not take it; and the request for any other id is the one that was always sent. An id that holds a `?` (the
 * query starts there), a `;` (a server may cut the path parameters off) or a lone surrogate (sent as another character) is not
 * sent by a request that changes or deletes. The reads by id that a delete makes on its way write `%` and `/` the same way; where
 * what they read says what is changed, the function refuses the id before it reads.
 *
 * Run with:
 *
 *        npm run test:only DeletePathNames
 *
 * The HTTP layer (`BaseApi`) is replaced by a fake that records every request and refuses the path of a request as the
 * instances of the library do (it calls `assertRequestPath` first). Nothing here needs a tenant or a recording.
 */
import { jest } from '@jest/globals';
import type { State } from '../shared/State';

type Call = { method: string; url: string };

const calls: Call[] = [];
/** the answer of the tree list, for the test of the delete of every journey */
let listed: { _id: string }[] = [];
/** the nodes that the delete of a journey answers with */
let treeNodes: Record<string, { nodeType: string }> = {};

function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      assertRequestPath(url);
      calls.push({ method, url });
      // the lists of the journeys and of the connectors
      if (
        url.includes('trees?_queryFilter') ||
        (url.includes('_queryFilter') && url.includes('provisioner.openicf'))
      ) {
        return { data: { result: listed } };
      }
      // a journey that was deleted is not there any more
      if (method === 'GET' && url.includes('/trees/')) {
        throw Object.assign(new Error('Not Found'), {
          isAxiosError: true,
          response: { status: 404, data: {} },
        });
      }
      return { data: { _id: 'x', nodes: treeNodes, result: [] } };
    };
  return {
    get: record('GET'),
    put: record('PUT'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
}

const { assertRequestPath } = await import('./RequestPathRefusal');

jest.unstable_mockModule('./BaseApi', () => ({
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
const AIAgent = await import('./AIAgentApi');
const Agent = await import('./AgentApi');
const CirclesOfTrust = await import('./CirclesOfTrustApi');
const IdmConfig = await import('./IdmConfigApi');
const IdmSystem = await import('./IdmSystemApi');
const ManagedObject = await import('./ManagedObjectApi');
const ManagedSystemObject = await import('./ManagedSystemObjectApi');
const Node = await import('./NodeApi');
const OAuth2Client = await import('./OAuth2ClientApi');
const TrustedJwtIssuer = await import('./OAuth2TrustedJwtIssuerApi');
const Policies = await import('./PoliciesApi');
const PolicySet = await import('./PolicySetApi');
const Realm = await import('./RealmApi');
const ResourceTypes = await import('./ResourceTypesApi');
const Saml2 = await import('./Saml2Api');
const SecretStore = await import('./SecretStoreApi');
const SocialIdp = await import('./SocialIdentityProvidersApi');
const Tree = await import('./TreeApi');
const AdminFederation = await import('./cloud/AdminFederationProvidersApi');
const CSRs = await import('./cloud/EnvCSRsApi');
const Certificates = await import('./cloud/EnvCertificatesApi');
const Promotion = await import('./cloud/EnvPromotionApi');
const Log = await import('./cloud/LogApi');
const Secrets = await import('./cloud/SecretsApi');
const Telemetry = await import('./cloud/TelemetryApi');
const Variables = await import('./cloud/VariablesApi');
const WSFed = await import('./cloud/WSFedApi');
const CertificationTemplate =
  await import('./cloud/iga/IgaCertificationTemplateApi');
const Event = await import('./cloud/iga/IgaEventApi');
const Glossary = await import('./cloud/iga/IgaGlossaryApi');
const RequestForm = await import('./cloud/iga/IgaRequestFormApi');
const RequestType = await import('./cloud/iga/IgaRequestTypeApi');
const Scope = await import('./cloud/iga/IgaScopeApi');
const Workflow = await import('./cloud/iga/IgaWorkflowApi');

const frodo = FrodoLib({
  host: 'https://openam-matrix.example.com/am',
  deploymentType: 'cloud',
  realm: 'alpha',
});
const state: State = frodo.state;

/** an id with characters that a request carries as they are, so that a request that changed shows */
const ORDINARY = "zz My Id_1.2:a@b+c,(d)'e&f=g$h!i*j~k";

beforeEach(() => {
  calls.length = 0;
  listed = [];
  treeNodes = {};
});

async function sent(run: () => Promise<unknown>): Promise<string[]> {
  calls.length = 0;
  await run();
  return calls.map(({ method, url }) => `${method} ${url}`);
}

type Row = [
  name: string,
  call: (id: string) => Promise<unknown>,
  /** true where the route takes a `%2F` inside a name (the services of a realm) */
  takesSlash?: boolean,
];

const ROWS: Row[] = [
  ['deleteAIAgent', (id) => AIAgent.deleteAIAgent({ agentId: id, state })],
  [
    'deleteAgentByTypeAndId',
    (id) =>
      Agent.deleteAgentByTypeAndId({
        agentType: 'WebAgent',
        agentId: id,
        state,
      }),
  ],
  [
    'deleteCircleOfTrust',
    (id) => CirclesOfTrust.deleteCircleOfTrust({ cotId: id, state }),
  ],
  [
    'deleteSystemObject',
    (id) =>
      IdmSystem.deleteSystemObject({
        systemName: 'OUD',
        systemObjectType: '__ACCOUNT__',
        systemObjectId: id,
        state,
      }),
  ],
  [
    'deleteManagedObject',
    (id) =>
      ManagedObject.deleteManagedObject({ type: 'alpha_user', id, state }),
  ],
  [
    'deleteManagedObjectSchemaProperty',
    (id) =>
      ManagedObject.deleteManagedObjectSchemaProperty({
        type: 'alpha_user',
        propertyName: id,
        state,
      }),
  ],
  [
    'deleteManagedSystemObject',
    (id) =>
      ManagedSystemObject.deleteManagedSystemObject({
        type: 'svcacct',
        id,
        state,
      }),
  ],
  [
    'deleteNode',
    (id) =>
      Node.deleteNode({
        nodeId: id,
        nodeType: 'ScriptedDecisionNode',
        nodeTypeVersion: '1.0',
        state,
      }),
  ],
  [
    'getNode, which a delete of a journey makes',
    (id) =>
      Node.getNode({
        nodeId: id,
        nodeType: 'PageNode',
        nodeTypeVersion: '1.0',
        state,
      }),
  ],
  [
    'deleteOAuth2Client',
    (id) => OAuth2Client.deleteOAuth2Client({ id, state }),
  ],
  [
    'deleteOAuth2TrustedJwtIssuer',
    (id) => TrustedJwtIssuer.deleteOAuth2TrustedJwtIssuer({ id, state }),
  ],
  ['deletePolicy', (id) => Policies.deletePolicy({ policyId: id, state })],
  [
    'deletePolicySet',
    (id) => PolicySet.deletePolicySet({ policySetName: id, state }),
  ],
  ['deleteRealm', (id) => Realm.deleteRealm({ realmId: id, state })],
  [
    'deleteResourceType',
    (id) => ResourceTypes.deleteResourceType({ resourceTypeUuid: id, state }),
  ],
  [
    'deleteProvider (SAML entity provider)',
    (id) => Saml2.deleteProvider({ location: 'hosted', entityId64: id, state }),
  ],
  [
    'deleteSecretStore',
    (id) =>
      SecretStore.deleteSecretStore({
        secretStoreId: id,
        secretStoreTypeId: 'FileSystemSecretStore',
        globalConfig: false,
        state,
      }),
  ],
  [
    'deleteSecretStoreMapping',
    (id) =>
      SecretStore.deleteSecretStoreMapping({
        secretStoreId: 'a-store',
        secretStoreTypeId: 'FileSystemSecretStore',
        secretId: id,
        globalConfig: false,
        state,
      }),
  ],
  [
    'getSecretStoreMappings, which a delete of all mappings makes',
    (id) =>
      SecretStore.getSecretStoreMappings({
        secretStoreId: id,
        secretStoreTypeId: 'FileSystemSecretStore',
        globalConfig: false,
        state,
      }),
  ],
  [
    'deleteProviderByTypeAndId (social identity provider)',
    (id) =>
      SocialIdp.deleteProviderByTypeAndId({
        type: 'oidcConfig',
        providerId: id,
        state,
      }),
    true,
  ],
  ['deleteTree', (id) => Tree.deleteTree({ treeId: id, state })],
  [
    'deleteProviderByTypeAndId (admin federation)',
    (id) =>
      AdminFederation.deleteProviderByTypeAndId({
        providerType: 'oidcConfig',
        providerId: id,
        state,
      }),
    true,
  ],
  ['deleteCSR', (id) => CSRs.deleteCSR({ csrId: id, state })],
  [
    'deleteCertificate',
    (id) => Certificates.deleteCertificate({ certificateId: id, state }),
  ],
  [
    'getCertificate, which a delete of a certificate makes',
    (id) => Certificates.getCertificate({ certificateId: id, state }),
  ],
  [
    'updateCertificate, which a forced delete of a certificate makes',
    (id) =>
      Certificates.updateCertificate({
        certificateId: id,
        active: false,
        state,
      }),
  ],
  [
    'unlockEnvironment',
    (id) => Promotion.unlockEnvironment({ promotionId: id, state }),
  ],
  ['deleteLogApiKey', (id) => Log.deleteLogApiKey({ keyId: id, state })],
  [
    'getLogApiKey, which a delete of a log API key makes',
    (id) => Log.getLogApiKey({ keyId: id, state }),
  ],
  [
    'deleteTelemetryExporter',
    (id) =>
      Telemetry.deleteTelemetryExporter({
        category: 'otlp',
        exporterId: id,
        state,
      }),
  ],
  ['deleteSecret', (id) => Secrets.deleteSecret({ secretId: id, state })],
  [
    'deleteVersionOfSecret',
    (id) =>
      Secrets.deleteVersionOfSecret({ secretId: id, version: '1', state }),
  ],
  [
    'deleteVariable',
    (id) => Variables.deleteVariable({ variableId: id, state }),
  ],
  [
    'deleteSigningKeyPairById',
    (id) => WSFed.deleteSigningKeyPairById({ id, state }),
  ],
  [
    'deleteSigningKeyPairCertificate',
    (id) => WSFed.deleteSigningKeyPairCertificate({ keyPairId: id, state }),
  ],
  ['deleteIdpAdapterById', (id) => WSFed.deleteIdpAdapterById({ id, state })],
  [
    'deleteCertificationTemplate',
    (id) =>
      CertificationTemplate.deleteCertificationTemplate({
        templateId: id,
        state,
      }),
  ],
  ['deleteEvent', (id) => Event.deleteEvent({ eventId: id, state })],
  [
    'deleteGlossarySchema',
    (id) => Glossary.deleteGlossarySchema({ glossaryId: id, state }),
  ],
  [
    'deleteApplicationGlossary',
    (id) => Glossary.deleteApplicationGlossary({ applicationId: id, state }),
  ],
  [
    'deleteRequestForm',
    (id) => RequestForm.deleteRequestForm({ formId: id, state }),
  ],
  [
    'deleteRequestType',
    (id) => RequestType.deleteRequestType({ typeId: id, state }),
  ],
  ['deleteScope', (id) => Scope.deleteScope({ id, state })],
  [
    'getDraftWorkflow, which a delete of orphaned assignments makes',
    (id) => Workflow.getDraftWorkflow({ workflowId: id, state }),
  ],
  [
    'getPublishedWorkflow, which a delete of orphaned assignments makes',
    (id) => Workflow.getPublishedWorkflow({ workflowId: id, state }),
  ],
  [
    'deleteDraftWorkflow',
    (id) => Workflow.deleteDraftWorkflow({ workflowId: id, state }),
  ],
  [
    'deletePublishedWorkflow',
    (id) => Workflow.deletePublishedWorkflow({ workflowId: id, state }),
  ],
];

/** Ids that a request cannot address as they are: each is refused and nothing is sent. `#` is refused by the guard. */
const UNADDRESSABLE: [string, string][] = [
  ['an id with a `?`', 'zz?x'],
  ['an id with a `;`', 'zz;x'],
  ['an id with a `#`', 'zz#x'],
  ['an id with a lone surrogate', 'zz\ud800'],
];

/** The other names that a changed route puts into its path: the type, the store, the system and the version. */
const SLOTS: [string, (value: string) => Promise<unknown>][] = [
  [
    'the node type of deleteNode',
    (value) =>
      Node.deleteNode({
        nodeId: 'a-node',
        nodeType: value,
        nodeTypeVersion: '1.0',
        state,
      }),
  ],
  [
    'the node type of getNode',
    (value) =>
      Node.getNode({
        nodeId: 'a-node',
        nodeType: value,
        nodeTypeVersion: '1.0',
        state,
      }),
  ],
  [
    'the system name of deleteSystemObject',
    (value) =>
      IdmSystem.deleteSystemObject({
        systemName: value,
        systemObjectType: '__ACCOUNT__',
        systemObjectId: 'an-id',
        state,
      }),
  ],
  [
    'the object type of deleteSystemObject',
    (value) =>
      IdmSystem.deleteSystemObject({
        systemName: 'OUD',
        systemObjectType: value,
        systemObjectId: 'an-id',
        state,
      }),
  ],
  [
    'the provider type of a social identity provider',
    (value) =>
      SocialIdp.deleteProviderByTypeAndId({
        type: value,
        providerId: 'an-id',
        state,
      }),
  ],
  [
    'the provider type of an admin federation provider',
    (value) =>
      AdminFederation.deleteProviderByTypeAndId({
        providerType: value,
        providerId: 'an-id',
        state,
      }),
  ],
  [
    'the version of deleteVersionOfSecret',
    (value) =>
      Secrets.deleteVersionOfSecret({
        secretId: 'an-id',
        version: value,
        state,
      }),
  ],
  [
    'the store type of deleteSecretStore',
    (value) =>
      SecretStore.deleteSecretStore({
        secretStoreId: 'a-store',
        secretStoreTypeId: value,
        globalConfig: false,
        state,
      }),
  ],
  [
    'the store id of deleteSecretStoreMapping',
    (value) =>
      SecretStore.deleteSecretStoreMapping({
        secretStoreId: value,
        secretStoreTypeId: 'FileSystemSecretStore',
        secretId: 'an-id',
        globalConfig: false,
        state,
      }),
  ],
  [
    'the store type of deleteSecretStoreMapping',
    (value) =>
      SecretStore.deleteSecretStoreMapping({
        secretStoreId: 'a-store',
        secretStoreTypeId: value,
        secretId: 'an-id',
        globalConfig: false,
        state,
      }),
  ],
  [
    'the store type of getSecretStoreMappings',
    (value) =>
      SecretStore.getSecretStoreMappings({
        secretStoreId: 'a-store',
        secretStoreTypeId: value,
        globalConfig: false,
        state,
      }),
  ],
];

describe.each(SLOTS)('%s', (name, call) => {
  test('is written as one name too', async () => {
    const [request] = await sent(() => call('zz%41'));
    expect(request).toContain('zz%2541');

    if (name.includes(' of get')) return;
    calls.length = 0;
    await expect(call('zz?x')).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe('a read whose answer says what is changed is not made for an id with a `?` or a `;`', () => {
  test.each([
    [
      'the workflow of the orphaned assignments',
      (id: string) =>
        frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
          undefined,
          id
        ),
    ],
    [
      'the request form that is deleted',
      (id: string) => frodo.cloud.iga.requestForm.deleteRequestForm(id),
    ],
    [
      'the certificate that a forced delete deactivates',
      (id: string) => frodo.cloud.env.cert.deleteCertificate(id, true, 0, 1),
    ],
  ])('%s: nothing is sent', async (_name, run) => {
    for (const id of ['zz?x', 'zz;x']) {
      await expect(run(id)).rejects.toThrow();
    }
    // not even the read
    expect(calls).toEqual([]);
  });

  test.each(['zz?x', 'zz;x'])(
    'a container node of a journey that is called %p is not read, and is a failed node',
    async (nodeId) => {
      treeNodes = { [nodeId]: { nodeType: 'PageNode' } };

      const result = await frodo.authn.journey.deleteJourney('Matrix', {
        deep: true,
        verbose: false,
        progress: false,
      });

      expect(result.nodes[nodeId]).toMatchObject({ status: 'error' });
      // the journey is deleted and looked for, and nothing else is sent
      expect(calls.map(({ method }) => method)).toEqual(['DELETE', 'GET']);
    }
  );
});

describe.each(ROWS)('%s', (_name, call, takesSlash) => {
  test('sends an ordinary id as it is, and every `%` as `%25`', async () => {
    const ordinary = await sent(() => call(ORDINARY));
    expect(ordinary).toHaveLength(1);
    expect(ordinary[0]).toContain(ORDINARY);

    await expect(sent(() => call('zz%41%42'))).resolves.toEqual([
      ordinary[0].replace(ORDINARY, 'zz%2541%2542'),
    ]);
  });

  if (_name.startsWith('get')) {
    // a plain read is not a delete: it is sent as before, and only the guard refuses a `#`
    test.each(['zz?x', 'zz;x'])('reads %p as before', async (id) => {
      const ordinary = await sent(() => call(ORDINARY));

      await expect(sent(() => call(id))).resolves.toEqual([
        ordinary[0].replace(ORDINARY, id),
      ]);
    });
  } else {
    test.each(UNADDRESSABLE)('sends nothing for %s', async (_why, id) => {
      await expect(call(id)).rejects.toThrow();
      expect(calls).toEqual([]);
    });
  }

  if (takesSlash) {
    test('sends every `/` as `%2F`, inside the one name', async () => {
      const ordinary = await sent(() => call(ORDINARY));

      await expect(sent(() => call('zz/x/y'))).resolves.toEqual([
        ordinary[0].replace(ORDINARY, 'zz%2Fx%2Fy'),
      ]);
    });
  } else {
    test('sends nothing for an id with a `/`', async () => {
      await expect(call('zz/x/y')).rejects.toMatchObject({
        code: 'REQUEST_PATH_REFUSED',
      });
      expect(calls).toEqual([]);
    });
  }
});

describe('the id of a config entity is a path of names', () => {
  test.each(UNADDRESSABLE)('sends nothing for %s', async (_why, id) => {
    await expect(
      IdmConfig.deleteConfigEntity({ entityId: `schedule/${id}`, state })
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  test('keeps its slash, and a `%` in it is written as `%25`', async () => {
    const run = (entityId: string) =>
      sent(() => IdmConfig.deleteConfigEntity({ entityId, state }));
    const [ordinary] = await run(`schedule/${ORDINARY}`);

    expect(ordinary).toContain(`/config/schedule/${ORDINARY}`);
    await expect(run('schedule/zz%41')).resolves.toEqual([
      ordinary.replace(ORDINARY, 'zz%2541'),
    ]);
  });
});

describe('a delete of the objects that an application owns', () => {
  const application = '/openidm/managed/alpha_application/';

  test('reads the application that the id names', async () => {
    await frodo.app.deleteApplicationOwnedObjectsById('zz%41');

    expect(calls[0].method).toBe('GET');
    expect(calls[0].url).toContain(`${application}zz%2541?`);
  });

  test.each(['zz/x', 'zz?x', 'zz;x'])(
    'reads and deletes nothing for %p, and the error names the id as it was given',
    async (id) => {
      await expect(
        frodo.app.deleteApplicationOwnedObjectsById(id)
      ).rejects.toThrow(`application ${id}`);
      expect(calls).toEqual([]);
    }
  );
});

describe('a deep delete of a connector', () => {
  test.each(['zz?x', 'zz;x'])(
    'deletes no mapping for a connector that is called %p: nothing is sent',
    async (name) => {
      await expect(
        frodo.idm.connector.deleteConnector(name, true)
      ).rejects.toThrow();
      expect(calls).toEqual([]);
    }
  );

  test('of every connector deletes no mapping of a listed one with a `?`', async () => {
    listed = [{ _id: 'provisioner.openicf/zz?x' }];

    await expect(frodo.idm.connector.deleteConnectors(true)).rejects.toThrow();
    // the list of the connectors is read, and nothing after it
    expect(calls.map(({ method }) => method)).toEqual(['GET']);
  });
});

describe('a delete of a journey', () => {
  const options = { deep: true, verbose: false, progress: false };
  const trees = '/realm-config/authentication/authenticationtrees/trees';
  const paths = () =>
    calls.map(({ method, url }) => `${method} ${url.split(trees)[1]}`);

  test('addresses the journey that the id names, in the delete and in the read that follows it', async () => {
    const result = await frodo.authn.journey.deleteJourney('Zion%41', options);

    expect(result.status).toBe('success');
    expect(paths()).toEqual(['DELETE /Zion%2541', 'GET /Zion%2541']);
  });

  test.each(['Login?x', 'Login;x', 'Login#x'])(
    'of %p is reported as failed and sends nothing, so that no other journey is deleted',
    async (journeyId) => {
      const result = await frodo.authn.journey.deleteJourney(
        journeyId,
        options
      );

      expect(result.status).toBe('error');
      expect(calls).toEqual([]);
    }
  );

  test('of every journey reports an id with a `/` as failed and deletes the others', async () => {
    listed = [{ _id: 'Zion%41' }, { _id: 'Zion/Login' }, { _id: 'Matrix' }];

    const result = await frodo.authn.journey.deleteJourneys({
      deep: true,
      verbose: false,
    });

    expect(Object.entries(result).map(([id, r]) => [id, r.status])).toEqual([
      ['Zion%41', 'success'],
      ['Zion/Login', 'error'],
      ['Matrix', 'success'],
    ]);
    expect(paths().slice(1)).toEqual([
      'DELETE /Zion%2541',
      'GET /Zion%2541',
      'DELETE /Matrix',
      'GET /Matrix',
    ]);
  });
});
