/**
 * Unit tests for how a delete writes an id into the path of its request: as the one name that it is (`encodePathName`). A `%` is
 * written as `%25`, so that `a%41` is not read as `aA`; a `/` is written as `%2F`, which the request path guard refuses on a
 * route that does not take it; and the request for any other id is the one that was always sent. The reads and writes by id that
 * a delete makes on its way are written the same way.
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

function generate() {
  const record =
    (method: string) =>
    async (url: string): Promise<{ data: unknown }> => {
      assertRequestPath(url);
      calls.push({ method, url });
      if (url.includes('trees?_queryFilter')) {
        return { data: { result: listed } };
      }
      // a journey that was deleted is not there any more
      if (method === 'GET' && url.includes('/trees/')) {
        throw Object.assign(new Error('Not Found'), {
          isAxiosError: true,
          response: { status: 404, data: {} },
        });
      }
      return { data: { _id: 'x', nodes: {}, result: [] } };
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

describe.each(ROWS)('%s', (_name, call, takesSlash) => {
  test('sends an ordinary id as it is, and a `%` as `%25`', async () => {
    const ordinary = await sent(() => call(ORDINARY));
    expect(ordinary).toHaveLength(1);
    expect(ordinary[0]).toContain(ORDINARY);

    await expect(sent(() => call('zz%41'))).resolves.toEqual([
      ordinary[0].replace(ORDINARY, 'zz%2541'),
    ]);
  });

  if (takesSlash) {
    test('sends a `/` as `%2F`, inside the one name', async () => {
      const ordinary = await sent(() => call(ORDINARY));

      await expect(sent(() => call('zz/x'))).resolves.toEqual([
        ordinary[0].replace(ORDINARY, 'zz%2Fx'),
      ]);
    });
  } else {
    test('sends nothing for an id with a `/`', async () => {
      await expect(call('zz/x')).rejects.toMatchObject({
        code: 'REQUEST_PATH_REFUSED',
      });
      expect(calls).toEqual([]);
    });
  }
});

describe('the id of a config entity is a path of names', () => {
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

  test('reads and deletes nothing for an id with a `/`', async () => {
    await expect(
      frodo.app.deleteApplicationOwnedObjectsById('zz/x')
    ).rejects.toThrow();
    expect(calls).toEqual([]);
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
