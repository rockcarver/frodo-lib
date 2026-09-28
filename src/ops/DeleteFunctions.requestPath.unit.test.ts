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
import { BULK_ITEM_METHODS } from '../test/deleteFunctionsCoverage';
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
const AM = `${HOST}/json/realms/root/realms/alpha`;
const ENV = 'https://openam-matrix.example.com/environment';
const IDM = 'https://openam-matrix.example.com/openidm';
const IGA = 'https://openam-matrix.example.com/iga';
const AM_SERVICES = `${HOST}/json/realms/root/realms/alpha/realm-config/services`;
const frodo = FrodoLib({
  host: HOST,
  deploymentType: 'cloud',
  realm: 'alpha',
});
/** a deployment that has secret stores to delete (a Cloud deployment refuses to delete one) */
const classic = FrodoLib({
  host: HOST,
  deploymentType: 'classic',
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
  idRule: 'segment' | 'configEntity';
  /** when a function has several rows: what is different */
  label?: string;
  /** the deployment that the function is called on: the one of Cloud (default) or a classic one */
  on?: 'classic';
  /** ids that this function does not refuse because what it sends is another id (a function that adds to the id, or that reads an empty one as none) */
  exclude?: (id: string) => boolean;
  /** the error of a function that reports a refusal in what it returns, as `deleteJourney` does */
  fromValue?: (value: unknown) => InstanceType<typeof FrodoError> | undefined;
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
    idRule: 'segment',
    extraHostile: hostileRealmServices.filter((id) => id.includes(MARK)),
    extraBare: hostileRealmServices.filter((id) => !id.includes(MARK)),
    call: (f, id) => f.service.deleteFullService(id),
  },
  {
    method: 'service.deleteFullService',
    idRule: 'segment',
    label: 'global',
    extraHostile: hostileGlobalServices,
    extraBare: hostileGlobalServicesBare,
    call: (f, id) => f.service.deleteFullService(id, true),
  },
  {
    method: 'service.deleteServiceNextDescendent',
    idRule: 'segment',
    extraHostile: hostileRealmServices.filter((id) => id.includes(MARK)),
    extraBare: hostileRealmServices.filter((id) => !id.includes(MARK)),
    call: (f, id) => f.service.deleteServiceNextDescendent(id, 'child'),
  },
  {
    method: 'service.deleteServiceNextDescendent',
    idRule: 'segment',
    label: 'global',
    extraHostile: hostileGlobalServices,
    extraBare: hostileGlobalServicesBare,
    call: (f, id) => f.service.deleteServiceNextDescendent(id, 'child', true),
  },
  {
    method: 'service.deleteServiceNextDescendents',
    idRule: 'segment',
    extraHostile: hostileRealmServices.filter((id) => id.includes(MARK)),
    extraBare: hostileRealmServices.filter((id) => !id.includes(MARK)),
    call: (f, id) => f.service.deleteServiceNextDescendents(id),
  },
  {
    method: 'service.deleteServiceNextDescendents',
    idRule: 'segment',
    label: 'global',
    extraHostile: hostileGlobalServices,
    extraBare: hostileGlobalServicesBare,
    call: (f, id) => f.service.deleteServiceNextDescendents(id, true),
  },
  {
    method: 'idm.connector.deleteConnector',
    idRule: 'segment',
    call: (f, id) => f.idm.connector.deleteConnector(id),
  },
  {
    method: 'idm.connector.deleteConnector',
    idRule: 'segment',
    label: 'deep',
    call: (f, id) => f.idm.connector.deleteConnector(id, true),
  },
  {
    method: 'email.template.deleteEmailTemplate',
    idRule: 'segment',
    call: (f, id) => f.email.template.deleteEmailTemplate(id),
  },
  {
    // the id of a new-style mapping is the prefix and the name
    method: 'idm.mapping.deleteMapping',
    idRule: 'segment',
    call: (f, id) => f.idm.mapping.deleteMapping(`mapping/${id}`),
  },
  {
    method: 'idm.config.deleteConfigEntity',
    idRule: 'configEntity',
    call: (f, id) => f.idm.config.deleteConfigEntity(id),
  },
  // ---- the ids that the caller gives, in the families of the second half
  {
    method: 'app.deleteApplication',
    idRule: 'segment',
    call: (f, id) => f.app.deleteApplication(id, false),
  },
  {
    // on an IGA tenant the glossary of the application is deleted first: nothing is requested for the refused id
    method: 'app.deleteApplication',
    idRule: 'segment',
    label: 'IGA',
    call: async (f, id) => {
      f.state.setIsIGA(true);
      try {
        return await f.app.deleteApplication(id, true);
      } finally {
        f.state.setIsIGA(false);
      }
    },
  },
  {
    method: 'app.deleteApplicationOwnedObjectsById',
    idRule: 'segment',
    call: (f, id) => f.app.deleteApplicationOwnedObjectsById(id),
  },
  {
    method: 'authn.journey.deleteJourney',
    idRule: 'segment',
    // a journey that is not deleted is reported in the status that it returns
    fromValue: (value) => {
      const status = value as { status?: string; error?: unknown };
      return status?.status === 'error'
        ? (status.error as InstanceType<typeof FrodoError>)
        : undefined;
    },
    call: (f, id) =>
      f.authn.journey.deleteJourney(id, { deep: true, verbose: false }),
  },
  {
    method: 'authn.node.deleteNode',
    idRule: 'segment',
    label: 'node id',
    call: (f, id) => f.authn.node.deleteNode(id, 'ScriptedDecisionNode'),
  },
  {
    method: 'authn.node.deleteNode',
    idRule: 'segment',
    label: 'node type',
    call: (f, id) => f.authn.node.deleteNode('a-node', id),
  },
  {
    method: 'authn.node.deleteCustomNode',
    idRule: 'segment',
    // the id that is sent is the one that the caller gave and `-1`: an id that is only refused for its end (a blank, a dot) is a name then
    exclude: (id) => isRequestSegment(`${id}-1`),
    call: (f, id) => f.authn.node.deleteCustomNode(id),
  },
  {
    method: 'authz.policy.deletePolicy',
    idRule: 'segment',
    call: (f, id) => f.authz.policy.deletePolicy(id),
  },
  {
    method: 'authz.policySet.deletePolicySet',
    idRule: 'segment',
    call: (f, id) => f.authz.policySet.deletePolicySet(id),
  },
  {
    method: 'authz.resourceType.deleteResourceType',
    idRule: 'segment',
    call: (f, id) => f.authz.resourceType.deleteResourceType(id),
  },
  {
    method: 'cloud.adminFed.deleteAdminFederationProvider',
    idRule: 'segment',
    call: (f, id) => f.cloud.adminFed.deleteAdminFederationProvider(id),
  },
  {
    method: 'cloud.env.cert.deleteCertificate',
    idRule: 'segment',
    call: (f, id) => f.cloud.env.cert.deleteCertificate(id),
  },
  {
    method: 'cloud.env.csr.deleteCSR',
    idRule: 'segment',
    call: (f, id) => f.cloud.env.csr.deleteCSR(id),
  },
  {
    method: 'cloud.iga.certificationTemplate.deleteCertificationTemplate',
    idRule: 'segment',
    call: (f, id) =>
      f.cloud.iga.certificationTemplate.deleteCertificationTemplate(id),
  },
  {
    method: 'cloud.iga.event.deleteEvent',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.event.deleteEvent(id),
  },
  {
    method: 'cloud.iga.glossary.deleteGlossarySchema',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.glossary.deleteGlossarySchema(id),
  },
  {
    method: 'cloud.iga.requestForm.deleteRequestForm',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.requestForm.deleteRequestForm(id),
  },
  {
    method: 'cloud.iga.requestType.deleteRequestType',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.requestType.deleteRequestType(id),
  },
  {
    method: 'cloud.iga.scope.deleteScope',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.scope.deleteScope(id),
  },
  {
    method: 'cloud.iga.workflow.deleteDraftWorkflow',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.workflow.deleteDraftWorkflow(id),
  },
  {
    method: 'cloud.iga.workflow.deletePublishedWorkflow',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.workflow.deletePublishedWorkflow(id),
  },
  {
    // one refusal, before the draft and before the published workflow: the result callback is not called
    method: 'cloud.iga.workflow.deleteWorkflow',
    idRule: 'segment',
    call: (f, id) => f.cloud.iga.workflow.deleteWorkflow(id),
  },
  {
    method: 'cloud.log.deleteLogApiKey',
    idRule: 'segment',
    call: (f, id) => f.cloud.log.deleteLogApiKey(id),
  },
  {
    method: 'cloud.secret.deleteSecret',
    idRule: 'segment',
    call: (f, id) => f.cloud.secret.deleteSecret(id),
  },
  {
    method: 'cloud.secret.deleteVersionOfSecret',
    idRule: 'segment',
    label: 'secret id',
    call: (f, id) => f.cloud.secret.deleteVersionOfSecret(id, '1'),
  },
  {
    method: 'cloud.secret.deleteVersionOfSecret',
    idRule: 'segment',
    label: 'version',
    call: (f, id) => f.cloud.secret.deleteVersionOfSecret('a-secret', id),
  },
  {
    method: 'cloud.variable.deleteVariable',
    idRule: 'segment',
    call: (f, id) => f.cloud.variable.deleteVariable(id),
  },
  {
    method: 'cloud.wsfed.deleteSigningKeyPairById',
    idRule: 'segment',
    call: (f, id) => f.cloud.wsfed.deleteSigningKeyPairById(id),
  },
  {
    method: 'cloud.wsfed.deleteSigningKeyPairCertificate',
    idRule: 'segment',
    call: (f, id) => f.cloud.wsfed.deleteSigningKeyPairCertificate(id),
  },
  {
    method: 'cloud.wsfed.deleteIdpAdapterById',
    idRule: 'segment',
    call: (f, id) => f.cloud.wsfed.deleteIdpAdapterById(id),
  },
  {
    method: 'idm.managed.deleteManagedObject',
    idRule: 'segment',
    label: 'id',
    call: (f, id) => f.idm.managed.deleteManagedObject('alpha_user', id),
  },
  {
    method: 'idm.managed.deleteManagedObject',
    idRule: 'segment',
    label: 'type',
    call: (f, id) => f.idm.managed.deleteManagedObject(id, 'an-object'),
  },
  {
    method: 'idm.managedSystem.deleteManagedSystemObject',
    idRule: 'segment',
    label: 'id',
    call: (f, id) =>
      f.idm.managedSystem.deleteManagedSystemObject('svcacct', id),
  },
  {
    // the workflow id goes into the path of two reads; the other ids that the function takes select which assignments are looked at
    method: 'cloud.iga.requestForm.deleteOrphanedRequestFormAssignments',
    idRule: 'segment',
    label: 'workflow id',
    // an empty id is no id: the function looks at the assignments of every workflow
    exclude: (id) => id === '',
    call: (f, id) =>
      f.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
        undefined,
        id
      ),
  },
  {
    method: 'idm.managed.deleteManagedObjects',
    idRule: 'segment',
    label: 'type',
    call: (f, id) => f.idm.managed.deleteManagedObjects(id, 'true'),
  },
  {
    method: 'idm.managedSystem.deleteManagedSystemObjects',
    idRule: 'segment',
    label: 'type',
    call: (f, id) => f.idm.managedSystem.deleteManagedSystemObjects(id, 'true'),
  },
  {
    method: 'idm.managedSystem.deleteManagedSystemObject',
    idRule: 'segment',
    label: 'type',
    call: (f, id) =>
      f.idm.managedSystem.deleteManagedSystemObject(id, 'an-object'),
  },
  {
    method: 'idm.system.deleteSystemObject',
    idRule: 'segment',
    label: 'system',
    call: (f, id) =>
      f.idm.system.deleteSystemObject(id, '__ACCOUNT__', 'an-object'),
  },
  {
    method: 'idm.system.deleteSystemObject',
    idRule: 'segment',
    label: 'type',
    call: (f, id) => f.idm.system.deleteSystemObject('OUD', id, 'an-object'),
  },
  {
    // the id of an object of an external system: it goes into the path, so it is one name too
    method: 'idm.system.deleteSystemObject',
    idRule: 'segment',
    label: 'id',
    call: (f, id) => f.idm.system.deleteSystemObject('OUD', '__ACCOUNT__', id),
  },
  {
    method: 'oauth2oidc.client.deleteOAuth2Client',
    idRule: 'segment',
    call: (f, id) => f.oauth2oidc.client.deleteOAuth2Client(id),
  },
  {
    method: 'oauth2oidc.external.deleteSocialIdentityProvider',
    idRule: 'segment',
    call: (f, id) => f.oauth2oidc.external.deleteSocialIdentityProvider(id),
  },
  {
    method: 'oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer',
    idRule: 'segment',
    call: (f, id) => f.oauth2oidc.issuer.deleteOAuth2TrustedJwtIssuer(id),
  },
  {
    method: 'realm.deleteRealm',
    idRule: 'segment',
    call: (f, id) => f.realm.deleteRealm(id),
  },
  {
    method: 'role.deleteInternalRole',
    idRule: 'segment',
    call: (f, id) => f.role.deleteInternalRole(id),
  },
  {
    method: 'roleSystem.deleteInternalSystemRole',
    idRule: 'segment',
    call: (f, id) => f.roleSystem.deleteInternalSystemRole(id),
  },
  {
    method: 'saml2.circlesOfTrust.deleteCircleOfTrust',
    idRule: 'segment',
    call: (f, id) => f.saml2.circlesOfTrust.deleteCircleOfTrust(id),
  },
  {
    method: 'script.deleteScript',
    idRule: 'segment',
    call: (f, id) => f.script.deleteScript(id),
  },
  {
    method: 'secretStore.deleteSecretStore',
    idRule: 'segment',
    label: 'id, type known',
    on: 'classic',
    call: (f, id) =>
      f.secretStore.deleteSecretStore(id, 'KeyStoreSecretStore', false),
  },
  {
    method: 'secretStore.deleteSecretStore',
    idRule: 'segment',
    label: 'id, type not known',
    on: 'classic',
    call: (f, id) => f.secretStore.deleteSecretStore(id, undefined, false),
  },
  {
    method: 'secretStore.deleteSecretStore',
    idRule: 'segment',
    label: 'type',
    on: 'classic',
    // an empty type is no type: the function finds the type of the store
    exclude: (id) => id === '',
    call: (f, id) => f.secretStore.deleteSecretStore('a-store', id, false),
  },
  {
    // the mappings of a store that the caller names: the store is found, and its mappings listed, with these ids
    method: 'secretStore.deleteSecretStoreMappings',
    idRule: 'segment',
    label: 'store id',
    on: 'classic',
    call: (f, id) =>
      f.secretStore.deleteSecretStoreMappings(id, 'KeyStoreSecretStore', false),
  },
  {
    method: 'secretStore.deleteSecretStoreMappings',
    idRule: 'segment',
    label: 'type',
    on: 'classic',
    exclude: (id) => id === '',
    call: (f, id) =>
      f.secretStore.deleteSecretStoreMappings('a-store', id, false),
  },
  {
    method: 'secretStore.deleteSecretStoreMapping',
    idRule: 'segment',
    label: 'store id',
    on: 'classic',
    call: (f, id) =>
      f.secretStore.deleteSecretStoreMapping(
        id,
        'KeyStoreSecretStore',
        'a-mapping',
        false
      ),
  },
  {
    method: 'secretStore.deleteSecretStoreMapping',
    idRule: 'segment',
    label: 'type',
    on: 'classic',
    exclude: (id) => id === '',
    call: (f, id) =>
      f.secretStore.deleteSecretStoreMapping('a-store', id, 'a-mapping', false),
  },
  {
    method: 'secretStore.deleteSecretStoreMapping',
    idRule: 'segment',
    label: 'mapping id',
    on: 'classic',
    call: (f, id) =>
      f.secretStore.deleteSecretStoreMapping(
        'a-store',
        'KeyStoreSecretStore',
        id,
        false
      ),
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
    'a CIMD profile id has a check of its own (checkCIMDProfileId) and the api layer encodes it',
  'oauth2oidc.cimd.deleteCIMDProfiles':
    'a CIMD profile id has a check of its own (checkCIMDProfileId) and the api layer encodes it',
  'conn.deleteConnectionProfile': 'a connection profile is a local file entry',
  'conn.deleteConnectionProfileAlias':
    'a connection profile is a local file entry',
  'cache.deleteHost': 'the token cache is a local file',
  'utils.json.deleteDeepByKey': 'a helper of an object, no request',
};

/** Facade functions that this test does not cover yet. A function leaves this list when it gets a row, a test of its list, or an exemption. */
const PENDING: string[] = [];

/** What the id of a refusal looks like: the fixed sentence of the helper, which says what the id is and never holds it. */
const REFUSAL = /^The [A-Za-z0-9 ]+ is not /;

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
      }[row.idRule],
      ...(row.extraHostile ?? []),
    ].filter((id) => !row.exclude?.(id));
    const bare = [
      ...{
        segment: hostileBare,
        configEntity: hostileBareConfigEntities,
      }[row.idRule],
      ...(row.extraBare ?? []),
    ].filter((id) => !row.exclude?.(id));

    test.each(ids)('%j', async (id) => {
      const error = await row
        .call(row.on === 'classic' ? classic : frodo, id)
        .then(
          (value) => row.fromValue?.(value),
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
      const error = await row
        .call(row.on === 'classic' ? classic : frodo, id)
        .then(
          (value) => row.fromValue?.(value),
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
      const error = (await frodo.idm.mapping
        .deleteMapping(id)
        .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;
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
    const error = (await frodo.idm.mapping
      .deleteMapping('sync/..')
      .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;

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

describe('ids that are one name are sent, in the families of the second half', () => {
  test.each([
    [
      'deleteScript',
      () => frodo.script.deleteScript('d2a2f1ae-0c1b-4f60-8f0e-6a9a4d7f2c11'),
      `${AM}/scripts/d2a2f1ae-0c1b-4f60-8f0e-6a9a4d7f2c11`,
    ],
    [
      'deleteSecret',
      () => frodo.cloud.secret.deleteSecret('esv-test-secret'),
      `${ENV}/secrets/esv-test-secret`,
    ],
    [
      'deleteVersionOfSecret',
      () => frodo.cloud.secret.deleteVersionOfSecret('esv-test-secret', '3'),
      `${ENV}/secrets/esv-test-secret/versions/3`,
    ],
    [
      'deleteVariable',
      () => frodo.cloud.variable.deleteVariable('esv-test-variable'),
      `${ENV}/variables/esv-test-variable`,
    ],
    [
      'deletePolicy, a blank inside the name',
      () => frodo.authz.policy.deletePolicy('Test Policy'),
      `${AM}/policies/Test Policy`,
    ],
    [
      'deletePolicySet',
      () => frodo.authz.policySet.deletePolicySet('a-policy-set'),
      `${AM}/applications/a-policy-set`,
    ],
    [
      'deleteResourceType',
      () => frodo.authz.resourceType.deleteResourceType('b4a1d3e4'),
      `${AM}/resourcetypes/b4a1d3e4`,
    ],
    [
      'deleteOAuth2Client',
      () => frodo.oauth2oidc.client.deleteOAuth2Client('a-client'),
      `${AM}/realm-config/agents/OAuth2Client/a-client`,
    ],
    [
      'deleteCircleOfTrust',
      () => frodo.saml2.circlesOfTrust.deleteCircleOfTrust('a-cot'),
      `${AM}/realm-config/federation/circlesoftrust/a-cot`,
    ],
    [
      'deleteInternalRole',
      () => frodo.role.deleteInternalRole('a-role'),
      `${IDM}/internal/role/a-role`,
    ],
    [
      'deleteInternalSystemRole, the listed spelling of the id',
      () => frodo.roleSystem.deleteInternalSystemRole('OpenIDM-Prometheus'),
      `${IDM}/internal/role/openidm-prometheus`,
    ],
    [
      'deleteManagedObject',
      () => frodo.idm.managed.deleteManagedObject('alpha_user', 'a-user'),
      `${IDM}/managed/alpha_user/a-user`,
    ],
    [
      'deleteSystemObject, the id of an object of an external system',
      () =>
        frodo.idm.system.deleteSystemObject(
          'OUD',
          '__ACCOUNT__',
          'uid=a user,ou=people'
        ),
      `${IDM}/system/OUD/__ACCOUNT__/uid=a user,ou=people`,
    ],
    [
      'deleteCertificate',
      () => frodo.cloud.env.cert.deleteCertificate('a-cert'),
      `${ENV}/certificates/a-cert`,
    ],
    [
      'deleteCSR',
      () => frodo.cloud.env.csr.deleteCSR('a-csr'),
      `${ENV}/csrs/a-csr`,
    ],
    [
      'deleteLogApiKey',
      () => frodo.cloud.log.deleteLogApiKey('a-key'),
      `https://openam-matrix.example.com/keys/a-key`,
    ],
    [
      'deleteEvent',
      () => frodo.cloud.iga.event.deleteEvent('an-event'),
      `${IGA}/governance/event/an-event`,
    ],
    [
      'deleteGlossarySchema',
      () => frodo.cloud.iga.glossary.deleteGlossarySchema('a-schema'),
      `${IGA}/commons/glossary/schema/a-schema`,
    ],
    [
      'deleteRealm',
      () => frodo.realm.deleteRealm('a-realm'),
      'https://openam-matrix.example.com/json/global-config/realms/a-realm',
    ],
  ])(
    '%s sends the delete for the id that it was given',
    async (_name, run, url) => {
      await run();

      expect(deletedUrls()).toEqual([url]);
    }
  );

  test('a store of the type that has one store and no id is deleted without an id: the request names the type and ends there', async () => {
    await classic.secretStore.deleteSecretStore(
      '',
      'EnvironmentAndSystemPropertySecretStore',
      false
    );
    await classic.secretStore.deleteSecretStoreMapping(
      '',
      'EnvironmentAndSystemPropertySecretStore',
      'a-mapping',
      false
    );

    expect(deletedUrls()).toEqual([
      `${AM}/realm-config/secrets/stores/EnvironmentAndSystemPropertySecretStore/`,
      `${AM}/realm-config/secrets/stores/EnvironmentAndSystemPropertySecretStore//mappings/a-mapping`,
    ]);
  });

  test('a store of any other type needs an id that is one name', async () => {
    await classic.secretStore.deleteSecretStore(
      'default-keystore',
      'KeyStoreSecretStore',
      false
    );

    expect(deletedUrls()).toEqual([
      `${AM}/realm-config/secrets/stores/KeyStoreSecretStore/default-keystore`,
    ]);
  });

  test('a CIMD profile has a check of its own, and the rule of one name does not apply to it', async () => {
    script = (call) =>
      call.method === 'POST' && call.url.endsWith('?_action=getAllTypes')
        ? { data: { result: [{ _id: 'CIMDProfile', name: 'CIMD profile' }] } }
        : undefined;

    await frodo.oauth2oidc.cimd.deleteCIMDProfile('a-cimd-profile');
    expect(deletedUrls()).toEqual([
      `${AM}/realm-config/agents/CIMDProfile/a-cimd-profile`,
    ]);

    // its own check refuses what it refuses, in its own words, and not in those of the rule of one name
    const error = (await frodo.oauth2oidc.cimd
      .deleteCIMDProfile('a/b')
      .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).not.toMatch(REFUSAL);
  });

  test("the entity id of a SAML2 provider is a URL: it is the caller's and it is not checked, the id that the tenant lists for it is", async () => {
    script = (call) =>
      call.method === 'GET' && call.url.includes('saml2?_queryFilter=entityId')
        ? {
            data: {
              result: [
                {
                  _id: 'aHR0cHM6Ly9zcC5leGFtcGxl',
                  entityId: 'https://sp.example.com/saml',
                  location: 'hosted',
                },
              ],
              resultCount: 1,
            },
          }
        : undefined;

    await frodo.saml2.entityProvider.deleteSaml2Provider(
      'https://sp.example.com/saml'
    );

    expect(deletedUrls()).toEqual([
      `${AM}/realm-config/saml2/hosted/aHR0cHM6Ly9zcC5leGFtcGxl`,
    ]);
  });
});

describe('deleteJourney reports a refused id like any other failure, and shows nothing', () => {
  test('the status is an error, no progress is started and the verbose text does not hold the id', async () => {
    const started = jest.fn(() => 'indicator');
    const printed: string[] = [];
    frodo.state.setCreateProgressHandler(started as never);
    frodo.state.setPrintHandler((message: string | object) => {
      printed.push(String(message));
    });
    try {
      const status = await frodo.authn.journey.deleteJourney(`${MARK}/x`, {
        deep: true,
        verbose: true,
      });

      expect(status.status).toBe('error');
      expect(status.nodes).toEqual({});
      expect(started).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
      expect(printed.join('\n')).toMatch(/is not one name/);
      expect(printed.join('\n')).not.toContain(MARK);
    } finally {
      frodo.state.setCreateProgressHandler(undefined);
      frodo.state.setPrintHandler(undefined);
    }
  });

  test('a node of the deleted journey whose id is not one name is one failed node: the others are deleted and the journey is deleted', async () => {
    const TREES = `${AM}/realm-config/authentication/authenticationtrees/trees`;
    script = (call) => {
      if (call.method === 'DELETE' && call.url === `${TREES}/a-journey`) {
        return {
          data: {
            nodes: {
              'node-one': { nodeType: 'ScriptedDecisionNode' },
              [`${MARK}/x`]: { nodeType: 'ScriptedDecisionNode' },
              'node-three': { nodeType: 'ScriptedDecisionNode' },
            },
          },
        };
      }
      if (call.method === 'GET' && call.url === `${TREES}/a-journey`) {
        throw Object.assign(new Error('Request failed with status code 404'), {
          isAxiosError: true,
          response: { status: 404, data: { code: 404 } },
        });
      }
      return undefined;
    };

    const status = (await frodo.authn.journey.deleteJourney('a-journey', {
      deep: true,
      verbose: false,
      progress: false,
    })) as { status: string; nodes: Record<string, { status: string }> };

    expect(status.status).toBe('success');
    expect(status.nodes['node-one'].status).toBe('success');
    expect(status.nodes['node-three'].status).toBe('success');
    expect(status.nodes[`${MARK}/x`].status).toBe('error');
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
  });
});

describe('what the facade cannot pass: the ops functions that the facade does not reach with every argument', () => {
  test.each(hostileSegments)(
    'deleteNode refuses the version of the node type %j before any request',
    async (version) => {
      const { deleteNode } = await import('./NodeOps');

      await expect(
        deleteNode({
          nodeId: 'a-node',
          nodeType: 'ScriptedDecisionNode',
          nodeTypeVersion: version,
          state: frodo.state,
        })
      ).rejects.toBeInstanceOf(FrodoError);

      expect(calls).toEqual([]);
    }
  );

  test.each(hostileSegments)(
    'the ops function deleteSecret refuses %j before any request (the facade method checks it itself and does not call it)',
    async (id) => {
      const { deleteSecret } = await import('./cloud/SecretsOps');

      await expect(
        deleteSecret({ secretId: id, state: frodo.state })
      ).rejects.toBeInstanceOf(FrodoError);

      expect(calls).toEqual([]);
    }
  );

  test.each(hostileSegments)(
    'pruneVersionsOfSecret refuses the secret id %j before any request',
    async (id) => {
      const error = (await frodo.cloud.secret
        .pruneVersionsOfSecret(id)
        .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;

      expect(error).toBeInstanceOf(FrodoError);
      expect(calls).toEqual([]);
      expect(error.message).toMatch(REFUSAL);
      expect(error.getCombinedMessage()).not.toContain(MARK);
    }
  );

  test('deleteWorkflow refuses an id that is not one name once, and does not call the result callback for the draft or the published workflow', async () => {
    const resultCallback = jest.fn();

    await expect(
      frodo.cloud.iga.workflow.deleteWorkflow(
        `${MARK}/x`,
        true,
        true,
        { force: false },
        resultCallback
      )
    ).rejects.toBeInstanceOf(FrodoError);

    expect(resultCallback).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe('deleteJourney reads a container node by its id before it deletes it', () => {
  test('a container node whose id is not one name is not read, is reported as a failed node, and the other nodes are deleted', async () => {
    const TREES = `${AM}/realm-config/authentication/authenticationtrees/trees`;
    script = (call) => {
      if (call.method === 'DELETE' && call.url === `${TREES}/a-journey`) {
        return {
          data: {
            nodes: {
              [`${MARK}/x`]: { nodeType: 'PageNode' },
              'node-three': { nodeType: 'ScriptedDecisionNode' },
            },
          },
        };
      }
      if (call.method === 'GET' && call.url === `${TREES}/a-journey`) {
        throw Object.assign(new Error('Request failed with status code 404'), {
          isAxiosError: true,
          response: { status: 404, data: { code: 404 } },
        });
      }
      return undefined;
    };

    const status = (await frodo.authn.journey.deleteJourney('a-journey', {
      deep: true,
      verbose: false,
      progress: false,
    })) as {
      status: string;
      nodes: Record<string, { status: string; error?: Error }>;
    };

    expect(status.nodes[`${MARK}/x`].status).toBe('error');
    expect(status.nodes[`${MARK}/x`].error.message).toMatch(REFUSAL);
    expect(status.nodes['node-three'].status).toBe('success');
    // no request names the refused id, the read of the container node included
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
  });
});

describe('deleteJourney with verbose output and a container node with an id that is not one name', () => {
  test('no printed text holds the id, and the refusal is printed once for the node', async () => {
    const TREES = `${AM}/realm-config/authentication/authenticationtrees/trees`;
    script = (call) => {
      if (call.method === 'DELETE' && call.url === `${TREES}/a-journey`) {
        return {
          data: {
            nodes: {
              [`${MARK}/x`]: { nodeType: 'PageNode' },
              'node-three': { nodeType: 'ScriptedDecisionNode' },
            },
          },
        };
      }
      if (call.method === 'GET' && call.url === `${TREES}/a-journey`) {
        throw Object.assign(new Error('Request failed with status code 404'), {
          isAxiosError: true,
          response: { status: 404, data: { code: 404 } },
        });
      }
      return undefined;
    };
    const printed: string[] = [];
    frodo.state.setPrintHandler((message: string | object) => {
      printed.push(String(message));
    });
    try {
      const status = await frodo.authn.journey.deleteJourney('a-journey', {
        deep: true,
        verbose: true,
        progress: false,
      });

      expect(status.nodes[`${MARK}/x`].status).toBe('error');
      // the refusal of the container node is printed, in words, and no printed text holds the id
      expect(
        printed.filter((text) => /container node/.test(text))
      ).toHaveLength(1);
      expect(printed.join('\n')).toMatch(/is not one name/);
      expect(printed.join('\n')).not.toContain(MARK);
    } finally {
      frodo.state.setPrintHandler(undefined);
    }
  });
});

describe('the adapter of the AI agent feature deletes a secret mapping through the api layer, so it checks the ids itself', () => {
  const makeTenant = async () => {
    const { createAIAgentFeatureRepairTenant } =
      await import('./cloud/idmFeature/AIAgentFeatureTenant');
    return createAIAgentFeatureRepairTenant(frodo.state);
  };

  test.each([
    [
      'store',
      [`${MARK}/x`, 'GoogleSecretManagerSecretStoreProvider', 'a-mapping'],
    ],
    ['type', ['ESV', `${MARK}/x`, 'a-mapping']],
    ['mapping', ['ESV', 'GoogleSecretManagerSecretStoreProvider', `${MARK}/x`]],
  ])(
    'refuses a %s id that is not one name, before any request',
    async (_what, [store, type, mapping]) => {
      const tenant = await makeTenant();

      await expect(
        tenant.deleteSecretMapping('alpha', store, type, mapping)
      ).rejects.toBeInstanceOf(FrodoError);

      expect(calls).toEqual([]);
    }
  );

  test('sends the delete for ids that are one name', async () => {
    const tenant = await makeTenant();

    await tenant.deleteSecretMapping(
      'alpha',
      'ESV',
      'GoogleSecretManagerSecretStoreProvider',
      'am.test.one'
    );

    expect(deletedUrls()).toEqual([
      `${AM}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.test.one`,
    ]);
  });
});

describe('a refused id of a listed certificate is not touched, with force or without', () => {
  const certificates = (ids: string[], inactive: string[] = []) => {
    const active = new Map(ids.map((id) => [id, !inactive.includes(id)]));
    return (call: Call) => {
      if (call.method === 'GET' && call.url === `${ENV}/certificates`) {
        return {
          data: ids.map((id) => ({ id, active: active.get(id), live: false })),
        };
      }
      if (call.method === 'PATCH') {
        active.set(decodeURIComponent(call.url.split('/').pop()), false);
        return {
          data: { id: call.url.split('/').pop(), active: false, live: false },
        };
      }
      if (
        call.method === 'GET' &&
        call.url.startsWith(`${ENV}/certificates/`)
      ) {
        const id = decodeURIComponent(call.url.split('/').pop());
        return { data: { id, active: active.get(id), live: false } };
      }
      return undefined;
    };
  };

  test.each([true, false])(
    'deleteCertificates(force: %s) sends nothing for the certificate, and handles the others as before',
    async (force) => {
      script = certificates(['good-one', `${MARK}/x`, 'good-three']);

      const error = (await frodo.cloud.env.cert
        .deleteCertificates(force, 1, 3)
        .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;

      // not one request names the refused id: no read, no deactivation (a PATCH), no delete
      expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
      expect(deletedUrls()).toEqual([
        `${ENV}/certificates/good-one`,
        `${ENV}/certificates/good-three`,
      ]);
      // an active certificate is deactivated first with force, and the good ones are, as before
      expect(
        calls.filter(({ method }) => method === 'PATCH').map(({ url }) => url)
      ).toEqual(
        force
          ? [`${ENV}/certificates/good-one`, `${ENV}/certificates/good-three`]
          : []
      );
      expect(error).toBeInstanceOf(FrodoError);
      expect(error.originalErrors).toHaveLength(1);
      expect(error.originalErrors[0].message).toMatch(REFUSAL);
      expect(error.originalErrors[0].message).not.toContain(MARK);
    }
  );

  test('with force on a list of active, inactive and refused certificates, only the active good ones are deactivated, every good one is deleted, and nothing at all is sent for a refused one', async () => {
    const refusedActive = `${MARK}/x`;
    const refusedInactive = `${MARK}/y`;
    script = certificates(
      [
        'active-one',
        'inactive-two',
        refusedActive,
        refusedInactive,
        'active-five',
      ],
      ['inactive-two', refusedInactive]
    );

    const error = (await frodo.cloud.env.cert
      .deleteCertificates(true, 1, 3)
      .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;

    // a request that deactivates is a PATCH: only the active certificates with a good id get one
    expect(
      calls
        .filter(({ method }) => method === 'PATCH')
        .map(({ url }) => url)
        .sort()
    ).toEqual([
      `${ENV}/certificates/active-five`,
      `${ENV}/certificates/active-one`,
    ]);
    // every certificate with a good id is deleted, the inactive one without a PATCH
    expect([...deletedUrls()].sort()).toEqual([
      `${ENV}/certificates/active-five`,
      `${ENV}/certificates/active-one`,
      `${ENV}/certificates/inactive-two`,
    ]);
    // nothing at all is sent for the two refused ones, the active one and the inactive one: they are two failed items
    expect(calls.some(({ url }) => url.includes(MARK))).toBe(false);
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.originalErrors).toHaveLength(2);
    for (const failure of error.originalErrors) {
      expect(failure.message).toMatch(REFUSAL);
      expect(failure.message).not.toContain(MARK);
    }
  });
});

describe('the optional arguments that a facade call can leave out', () => {
  const STORES = `${AM}/realm-config/secrets/stores`;
  const stores = (call: Call) => {
    if (
      call.method === 'POST' &&
      call.url === `${STORES}?_action=nextdescendents`
    ) {
      return {
        data: {
          result: [{ _id: 'a-store', _type: { _id: 'KeyStoreSecretStore' } }],
        },
      };
    }
    if (call.method === 'GET' && call.url.includes('/mappings?')) {
      return { data: { result: [{ _id: 'a-mapping' }] } };
    }
    return undefined;
  };

  test('deleteSecretStore without a type finds the type of the store, then deletes it', async () => {
    script = stores;

    await classic.secretStore.deleteSecretStore('a-store', undefined, false);

    expect(deletedUrls()).toEqual([`${STORES}/KeyStoreSecretStore/a-store`]);
  });

  test('deleteSecretStoreMapping without a type finds the type of the store, then deletes the mapping', async () => {
    script = stores;

    await classic.secretStore.deleteSecretStoreMapping(
      'a-store',
      undefined,
      'a-mapping',
      false
    );

    expect(deletedUrls()).toEqual([
      `${STORES}/KeyStoreSecretStore/a-store/mappings/a-mapping`,
    ]);
  });

  test('deleteSecretStoreMappings without a type finds the type of the store, then deletes every mapping', async () => {
    script = stores;

    await classic.secretStore.deleteSecretStoreMappings(
      'a-store',
      undefined,
      false
    );

    expect(deletedUrls()).toEqual([
      `${STORES}/KeyStoreSecretStore/a-store/mappings/a-mapping`,
    ]);
  });

  test.each(['x ', '..', '.', `${MARK} `])(
    'deleteCustomNode(%j) checks and sends the id with -1 that it adds: an id that is only refused for its end is a name then',
    async (id) => {
      expect(isRequestSegment(id)).toBe(false);
      expect(isRequestSegment(`${id}-1`)).toBe(true);

      await frodo.authn.node.deleteCustomNode(id);

      expect(deletedUrls()).toEqual([
        `${HOST}/json/node-designer/node-type/${id}-1`,
      ]);
    }
  );

  test.each(['x/', '../', `${MARK}?`, `;${MARK}`])(
    'deleteCustomNode(%j) is still refused with the -1 that it adds',
    async (id) => {
      expect(isRequestSegment(`${id}-1`)).toBe(false);

      await expect(
        frodo.authn.node.deleteCustomNode(id)
      ).rejects.toBeInstanceOf(FrodoError);

      expect(calls).toEqual([]);
    }
  );

  test('deleteScriptByName for a name that no script has fails with the text that the api function had, and deletes nothing', async () => {
    script = (call) =>
      call.method === 'GET' && call.url.includes('/scripts?_queryFilter=name')
        ? { data: { result: [], resultCount: 0 } }
        : undefined;

    const error = (await frodo.script
      .deleteScriptByName('no such script')
      .catch((e: unknown) => e)) as InstanceType<typeof FrodoError>;

    expect(error).toBeInstanceOf(FrodoError);
    expect(error.message).toBe(
      'Error deleting alpha realm script no such script'
    );
    expect(error.getCombinedMessage()).toContain(
      'Script with name no such script does not exist.'
    );
    expect(deletedUrls()).toEqual([]);
  });
});

describe('deleteOrphanedRequestFormAssignments takes a workflow id as an option, and does not need one', () => {
  test.each([
    ['without any id', [undefined, undefined]],
    ['with a workflow id that is one name', [undefined, 'a-workflow']],
  ])(
    '%s it reads the assignments and finds none to remove',
    async (_what, [formId, workflowId]) => {
      script = () => ({ data: { result: [], resultCount: 0, totalHits: 0 } });
      const removed =
        await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
          formId,
          workflowId
        );

      expect(removed).toEqual([]);
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.every(({ method }) => method !== 'DELETE')).toBe(true);
    }
  );
});

describe('deleteOrphanedRequestFormAssignments with an empty workflow id', () => {
  test('an empty workflow id is none: it is not refused, and it sends what a call without a workflow id sends', async () => {
    script = () => ({ data: { result: [], resultCount: 0, totalHits: 0 } });

    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      undefined
    );
    const without = calls.splice(0);
    await frodo.cloud.iga.requestForm.deleteOrphanedRequestFormAssignments(
      undefined,
      ''
    );

    expect(without.length).toBeGreaterThan(0);
    expect(calls).toEqual(without);
  });
});

describe('every delete function of the facade is accounted for', () => {
  const rowMethods = [...new Set(ROWS.map(({ method }) => method))];
  const lists = {
    'a row': rowMethods,
    'a test of its list': [...BULK, ...BULK_ITEM_METHODS],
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
        // a function may have a row (the ids that the caller gives) and a test of its list (the ids that the tenant gives)
        const rowAndList =
          (list === 'a row' && seen.get(name) === 'a test of its list') ||
          (list === 'a test of its list' && seen.get(name) === 'a row');
        if (seen.has(name) && !rowAndList)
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
