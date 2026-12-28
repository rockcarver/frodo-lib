/**
 * The rules for the file of one OAuth2 client, which the file set of the clients (`OAuth2ClientOps.ts`, their owner) and the
 * applications (the client that an application owns) share: the variable of its secret, the file of the client of an
 * application, what a push sends for a file, when a client is refused because it would be written without its secret, and
 * that no placeholder leaves a secret empty. Internal: none of them is on the facade. The read of a client of the tenant is given by the caller, so that this module does not
 * import the owner, which imports it.
 */
import { getAgentGroups } from '../../api/AgentApi';
import { type State } from '../../shared/State';
import {
  escapePlaceholders,
  serializeExportJson,
} from '../../utils/ExportFileFormatUtils';
import {
  isObject,
  isSecretMemberName,
} from '../../utils/secrets/ReplaceSecrets';
import {
  isResultSecretName,
  normalizeName,
} from '../../utils/secrets/SecretNames';
import { KEY_SET_FIELD_NAMES } from '../../utils/secrets/SecretPlaces';
import { WHOLE_REFERENCE } from '../../utils/secrets/SecretShapes';
import { FrodoError, isNotFoundError } from '../FrodoError';
import { type PushOutcome } from '../OpsTypes';
import {
  canSecretStoreHaveMappings,
  readSecretStoreMappings,
  readSecretStores,
} from '../SecretStoreOps';
import { toPlainShape } from './AgentFileShape';
import { redactedKeySetNotice, redactKeySets } from './AgentKeySets';
import { agentVariableName } from './AgentVariableName';
import {
  inRealm,
  ownMemberOf,
  parseAsWritten,
  statusWords,
  withoutRequest,
  type ListCompanions,
} from './FileSetEngine';
import { itemsOfPage } from './OperationNotAvailable';
import { applySecretRule, type SecretsOfObject } from './SecretRuleStep';

/** What was not written when a client is refused: the client on its own, or the application that owns it. */
export type ClientOwner = 'client' | 'application';

/** The read of one client of the realm that the state holds: `readOAuth2Client` of the owner, which the caller gives. */
export type ClientReader = (parameters: {
  clientId: string;
  state: State;
}) => Promise<unknown>;

/** A member of an OAuth2 client without the writable shape around it, and whether that shape says that it is inherited. */
function unwrapped(member: unknown): { value: unknown; inherited: boolean } {
  if (!isObject(member)) return { value: member, inherited: false };
  return {
    value: ownMemberOf(member, 'value'),
    inherited: ownMemberOf(member, 'inherited') === true,
  };
}

/** A property of an OAuth2 client, as a file, the tenant or an agent group holds it (see `unwrapped`). */
export function propertyOfClient(
  client: unknown,
  section: string,
  property: string
): { value: unknown; inherited: boolean } {
  const held = isObject(client) ? ownMemberOf(client, section) : undefined;
  return unwrapped(isObject(held) ? ownMemberOf(held, property) : undefined);
}

/** What a client states itself for a property: nothing when it is inherited, unset, `null` or empty. */
function statedProperty(
  client: unknown,
  section: string,
  property: string
): unknown {
  const { value, inherited } = propertyOfClient(client, section, property);
  return inherited || value === null || value === '' ? undefined : value;
}

/** A value that is a text that is not empty, or nothing. */
export const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** The text that an object holds itself under a member, or the empty text. */
const textMemberOf = (value: unknown, member: string): string => {
  const held = isObject(value) ? ownMemberOf(value, member) : undefined;
  return typeof held === 'string' ? held : '';
};

/** Whether a client type is the one of a confidential client, which has a secret. */
export const isConfidentialType = (type: string | undefined): boolean =>
  type?.toLowerCase() === 'confidential';

/**
 * Whether an OAuth2 client is confidential, and so has a secret: what it states, or what it inherits, as AM answers it.
 * @param {Record<string, unknown>} client the client, as the tenant answered it or in the plain shape
 * @returns {boolean} true for a confidential client
 */
function isConfidentialClient(client: Record<string, unknown>): boolean {
  return isConfidentialType(
    textOf(
      propertyOfClient(client, 'coreOAuth2ClientConfig', 'clientType').value
    )
  );
}

/** Whether a member holds a value. */
const isHeld = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';

/**
 * Write the variable of the secret of a client into the data of its file: into `userpassword` when the client needs a secret
 * or holds a password all the same, and the password that `coreOAuth2ClientConfig` holds is taken out. A password that is
 * already one whole reference (`${NAME}`, `&{esv.name}`), as an override gives it, stays where it is.
 * @param {Record<string, unknown>} data the data of the file, with every `${` of the client escaped; it is changed
 * @param {object} options the options
 * @param {boolean} options.needsSecret whether the client is confidential and its file has to name a secret (see `fileNeedsNoSecret`)
 * @param {string} options.variable the name of the variable
 * @returns {'variable' | 'removed' | undefined} `variable` when the variable was written; `removed` when a password was taken out and another place names the variable; nothing otherwise
 */
export function writeClientSecretVariable(
  data: Record<string, unknown>,
  { needsSecret, variable }: { needsSecret: boolean; variable: string }
): 'variable' | 'removed' | undefined {
  const core = ownMemberOf(data, 'coreOAuth2ClientConfig');
  let named = false;
  let taken = false;
  for (const holder of isObject(core) ? [data, core] : [data]) {
    const password = ownMemberOf(holder, 'userpassword');
    if (!isHeld(password)) continue;
    if (typeof password === 'string' && WHOLE_REFERENCE.test(password)) {
      named = true;
      continue;
    }
    // AM answers the password of the group with `null`: a value that is there all the same is not written
    delete holder.userpassword;
    taken = true;
  }
  if (named) return taken ? 'removed' : undefined;
  if (!taken && !needsSecret) return undefined;
  data.userpassword = `\${${variable}}`;
  return 'variable';
}

/**
 * The file of the OAuth2 client of an application: the plain shape, with every `${` escaped, the secret of a confidential client
 * whose file has to name one (see `fileNeedsNoSecret`) as a placeholder and a key set that holds private or secret key material as a placeholder. A password that the client holds
 * anyway is not written either. A client on its own gets its file from the split of the clients (`OAuth2ClientOps.ts`), which
 * names the variables of its secret and of its key set the same, and those of its other secrets otherwise.
 * @param {Record<string, unknown>} client the client, as plain data
 * @param {string} clientId the id of the client, which names the variables of its secret and of its key set
 * @param {string} realmFolder the folder of the realm, which names the variables
 * @param {unknown} group Optional. The agent group that the client names, which decides whether it uses a secret
 * @param {(text: string, length: number) => string} checksum Optional. The checksum function of the variables
 * @param {SecretsOfObject} secrets what the rule of the applications for secrets needs to know, which is applied to the client
 * @returns {{ content: string; notices: string[]; variables: string[]; secretLabel?: string }} the text of the file, what was replaced, the variables that it names, and the secret label that supplies the secret of a client whose file names none because of it
 */
export function clientFileOfApplication({
  client,
  clientId,
  realmFolder,
  group,
  checksum,
  secrets,
}: {
  client: Record<string, unknown>;
  clientId: string;
  realmFolder: string;
  group?: unknown;
  checksum?: (text: string, length: number) => string;
  secrets: SecretsOfObject;
}): {
  content: string;
  notices: string[];
  variables: string[];
  secretLabel?: string;
} {
  const data = escapePlaceholders(toPlainShape(client).value) as Record<
    string,
    unknown
  >;
  const notices: string[] = [];
  const variables: string[] = [];
  const secret = agentVariableName(
    realmFolder,
    clientId,
    'CLIENT_SECRET',
    checksum
  );
  const confidential = isConfidentialClient(client);
  const secretless = confidential
    ? fileNeedsNoSecret({ data, client, group })
    : undefined;
  const written = writeClientSecretVariable(data, {
    needsSecret: confidential && secretless === undefined,
    variable: secret,
  });
  if (written === 'variable') {
    variables.push(secret);
    notices.push(
      `OAuth2 client: The secret is not written: the file has \${${secret}} in its place, and a push fills it from the variable of that name`
    );
  }
  const keySet = agentVariableName(realmFolder, clientId, 'JWKSET', checksum);
  for (const redacted of redactKeySets(data, clientId, keySet)) {
    variables.push(redacted.variable);
    notices.push(`OAuth2 client: ${redactedKeySetNotice(redacted)}`);
  }
  // the rule of the applications for what is left, after the secret and the key set that the client has a variable of its own for
  applySecretRule(data, {
    ...secrets,
    // the record and the client of an application can hold a member of one name, each with a variable of its own
    part: 'oauth2-client',
    tell: (message) => notices.push(`OAuth2 client: ${message}`),
  });
  return {
    content: serializeExportJson({
      data,
      metadata: {},
      includeMeta: false,
      keepRev: false,
      keepModifiedProperties: true,
    }),
    notices,
    variables,
    ...(written === undefined && secretless?.label !== undefined
      ? { secretLabel: secretless.label }
      : {}),
  };
}

/** The members that the tenant keeps for a client and that a write never sends. */
const CLIENT_MEMBERS_NOT_SENT = [
  '_id',
  '_rev',
  '_pushApiVersion',
  'createdBy',
  'creationDate',
  'lastModifiedBy',
  'lastModifiedDate',
] as const;

/**
 * The OAuth2 client that is sent for the client of a file: without what the platform sets, and with the secret of the file
 * (`userpassword`, where a pull writes it) in `coreOAuth2ClientConfig.userpassword`, the member that holds the secret of an
 * OAuth2 client. Only a text that is not empty is a secret, in the plain shape or the writable one; anything else that the file
 * holds in one of the two places is not sent, and without a secret the member is `null`, which keeps the one of the tenant.
 * Internal: the push of the clients and the push of the applications send what it answers.
 * @param {Record<string, unknown>} client the object of the file, with its placeholders filled; it is not changed
 * @param {string} path the path of the file, for the message
 * @returns {Record<string, unknown>} a new object to send
 * @throws {FrodoError} if the file holds a secret in both places and they differ
 */
export function clientToSend(
  client: Record<string, unknown>,
  path: string
): Record<string, unknown> {
  const data = { ...client };
  for (const member of CLIENT_MEMBERS_NOT_SENT) delete data[member];
  const secret = textOf(unwrapped(ownMemberOf(data, 'userpassword')).value);
  delete data.userpassword;
  const core = ownMemberOf(data, 'coreOAuth2ClientConfig') ?? {};
  if (!isObject(core)) {
    if (secret === undefined) return data;
    throw new FrodoError(
      `The file ${path} holds a coreOAuth2ClientConfig that is not an object.`
    );
  }
  const other = textOf(unwrapped(ownMemberOf(core, 'userpassword')).value);
  if (secret !== undefined && other !== undefined && other !== secret) {
    throw new FrodoError(
      `The file ${path} holds two different secrets, userpassword and coreOAuth2ClientConfig.userpassword.`
    );
  }
  // with no secret to send, the member is `null`, as an export of the client holds it: a write of that keeps the secret that
  // the tenant holds, which a write without the member was not shown to do
  data.coreOAuth2ClientConfig = {
    ...core,
    userpassword: secret ?? other ?? null,
  };
  return data;
}

/** The token endpoint authentication methods with which a client shows who it is with a key or a certificate. */
const AUTHENTICATION_WITH_KEY: ReadonlySet<string> = new Set([
  'private_key_jwt',
  'tls_client_auth',
  'self_signed_tls_client_auth',
]);

/** The token endpoint authentication methods with which a client shows who it is without a secret. */
const AUTHENTICATION_WITHOUT_SECRET: ReadonlySet<string> = new Set([
  'none',
  ...AUTHENTICATION_WITH_KEY,
]);

/**
 * The token endpoint authentication methods with which a client shows its secret itself. With a Secret Label Identifier the
 * secret mapping of the realm supplies that secret. It supplies no other: with `client_secret_jwt`, and for what a client signs
 * or encrypts with its secret, the platform takes the password that the client holds.
 */
const AUTHENTICATION_WITH_LABELLED_SECRET: ReadonlySet<string> = new Set([
  'client_secret_basic',
  'client_secret_post',
]);

/** A Secret Label Identifier that the platform takes: letters, digits and periods, with no period at either end. */
const SECRET_LABEL_IDENTIFIER = /^[A-Za-z0-9](?:[A-Za-z0-9.]*[A-Za-z0-9])?$/;

/**
 * The secret label that supplies the secret with which a client authenticates, or undefined: the method shows the secret
 * itself, and the client has an identifier that the platform takes. A placeholder or a reference is none, as what it stands for
 * cannot be told.
 */
function secretLabelOf(
  method: string,
  identifier: unknown
): string | undefined {
  const text = textOf(identifier);
  return AUTHENTICATION_WITH_LABELLED_SECRET.has(method) &&
    text !== undefined &&
    SECRET_LABEL_IDENTIFIER.test(text)
    ? `am.applications.oauth2.client.${text}.secret`
    : undefined;
}

/**
 * The members of `signEncOAuth2ClientConfig` that name a signature of a token or a request object: with `HS256` and its like
 * the key is the secret. `tokenEndpointAuthSigningAlgorithm` counts for `private_key_jwt`, the one method without a secret for
 * which AM reads it, and for a secret that a label supplies: with `HS256` and its like an assertion of the client can only be
 * signed with the secret that the client holds.
 */
const SIGNING_ALGORITHMS = [
  'idTokenSignedResponseAlg',
  'userinfoSignedResponseAlg',
  'tokenIntrospectionSignedResponseAlg',
  'authorizationResponseSigningAlgorithm',
  'requestParameterSignedAlg',
] as const;

/** The members of `signEncOAuth2ClientConfig` that name how the key of an encryption is agreed. */
const ENCRYPTION_ALGORITHMS = [
  'idTokenEncryptionAlgorithm',
  'userinfoEncryptedResponseAlg',
  'tokenIntrospectionEncryptedResponseAlg',
  'authorizationResponseEncryptionAlgorithm',
  'requestParameterEncryptedAlg',
] as const;

/** An encryption whose key is the secret of the client, directly or to wrap the key that is used. */
const SECRET_KEY_ENCRYPTION = /^(dir|A\d{3}(GCM)?KW)$/i;

/**
 * What a property of a client holds once its file is written; `askTenant` false takes the client of the tenant only when it
 * has been read already, for a property whose default needs no secret.
 */
type PropertiesAfterWrite = (
  section: string,
  property: string,
  askTenant?: boolean
) => Promise<unknown>;

/**
 * The client of the tenant, or undefined when the tenant does not have it.
 * @throws {FrodoError} if it cannot be read, without the request that failed
 */
async function readClientOfTenant({
  clientId,
  path,
  realm,
  owner,
  readClient,
  state,
}: {
  clientId: string;
  path: string;
  realm: string;
  owner: ClientOwner;
  readClient: ClientReader;
  state: State;
}): Promise<unknown> {
  try {
    return await inRealm({
      realm,
      state,
      work: () => readClient({ clientId, state }),
    });
  } catch (error) {
    if (isNotFoundError(error)) return undefined;
    throw new FrodoError(
      `The client of the file ${path}, which holds no userpassword, cannot be read from the tenant: nothing was written for the ${owner}.`,
      withoutRequest(error)
    );
  }
}

/** The agent group that a client names. */
export const agentGroupOfClient = (client: unknown): string | undefined =>
  textOf(
    propertyOfClient(client, 'coreOAuth2ClientConfig', 'agentgroup').value
  );

/**
 * Whether a pull has to read the agent group of a client to know whether its file needs a secret: it names one, and it
 * authenticates with a key or a certificate, or with a secret that a label supplies. Any other client gets the variable
 * whatever its group holds.
 */
export function needsGroupForSecret(client: unknown): boolean {
  if (agentGroupOfClient(client) === undefined) return false;
  const method =
    textOf(
      propertyOfClient(
        client,
        'advancedOAuth2ClientConfig',
        'tokenEndpointAuthMethod'
      ).value
    ) ?? '';
  return (
    AUTHENTICATION_WITH_KEY.has(method) ||
    secretLabelOf(
      method,
      propertyOfClient(
        client,
        'coreOAuth2ClientConfig',
        'secretLabelIdentifier'
      ).value
    ) !== undefined
  );
}

/**
 * The agent groups of OAuth2 clients of the realm that the state holds.
 * @throws {FrodoError | Error} if they cannot be read, or the answer is not the whole list
 */
export async function readOAuth2ClientGroups({
  state,
}: {
  state: State;
}): Promise<unknown[]> {
  const page = await getAgentGroups({ state });
  return itemsOfPage<unknown>(page, 'agent groups').filter(
    (entry) =>
      textMemberOf(
        isObject(entry) ? ownMemberOf(entry, '_type') : undefined,
        '_id'
      ) === 'OAuth2Client'
  );
}

/**
 * The agent group of OAuth2 clients that a client file names, as the tenant holds it.
 * @throws {FrodoError} if the groups cannot be read or the realm has no such group, without the request that failed
 */
async function readGroupOfClient({
  groupId,
  path,
  realm,
  owner,
  state,
}: {
  groupId: string;
  path: string;
  realm: string;
  owner: ClientOwner;
  state: State;
}): Promise<unknown> {
  try {
    const groups = await inRealm({
      realm,
      state,
      work: () => readOAuth2ClientGroups({ state }),
    });
    const group = groups.find(
      (entry) => textMemberOf(entry, '_id') === groupId
    );
    if (group === undefined) {
      throw new FrodoError(
        'The realm has no agent group of OAuth2 clients with this id.'
      );
    }
    return group;
  } catch (error) {
    throw new FrodoError(
      `The agent group that the file ${path} names cannot be read from the tenant, and the file holds no userpassword: nothing was written for the ${owner}.`,
      withoutRequest(error)
    );
  }
}

/**
 * What the properties of a client hold once its file is written: what the file states, else what the agent group that the file
 * names holds, else what the client of the tenant inherits. A value that the client of the tenant has of its own is not taken:
 * the write replaces the client, and a file that leaves the property out does not keep it. The group and the client are each
 * read once, and only when a property needs it.
 * @returns {PropertiesAfterWrite} the reader of one property
 */
function propertiesAfterWrite({
  client,
  path,
  clientId,
  realm,
  owner,
  readClient,
  state,
}: {
  client: Record<string, unknown>;
  path: string;
  clientId: string;
  realm: string;
  owner: ClientOwner;
  readClient: ClientReader;
  state: State;
}): PropertiesAfterWrite {
  const groupId = agentGroupOfClient(client);
  let group: Promise<unknown> | undefined;
  let held: Promise<unknown> | undefined;
  return async (section, property, askTenant = true) => {
    const stated = statedProperty(client, section, property);
    if (stated !== undefined) return stated;
    if (groupId !== undefined) {
      group ??= readGroupOfClient({ groupId, path, realm, owner, state });
      return propertyOfClient(await group, section, property).value;
    }
    if (held === undefined && !askTenant) return undefined;
    held ??= readClientOfTenant({
      clientId,
      path,
      realm,
      owner,
      readClient,
      state,
    });
    const answered = propertyOfClient(await held, section, property);
    return answered.inherited ? answered.value : undefined;
  };
}

/** A text that holds a reference or a placeholder: what it stands for cannot be told. */
const isReferenceText = (text: string): boolean =>
  text.includes('${') || text.includes('&{');

/** The algorithms that a member names, one or a list of them, without the blanks around a name. */
const algorithmsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).map((name) =>
    typeof name === 'string' ? name.trim() : ''
  );

/** Whether a member names a signature whose key is the secret, in any case, or one that cannot be told. */
const maySignWithSecret = (value: unknown): boolean =>
  algorithmsOf(value).some(
    (name) => /^HS\d/i.test(name) || isReferenceText(name)
  );

/** Whether a member names an encryption whose key is the secret, in any case, or one that cannot be told. */
const mayEncryptWithSecret = (value: unknown): boolean =>
  algorithmsOf(value).some(
    (name) => SECRET_KEY_ENCRYPTION.test(name) || isReferenceText(name)
  );

/** What `idTokenEncryptionEnabled` holds when an ID token is not encrypted. */
const NOT_ENABLED: ReadonlySet<unknown> = new Set([
  undefined,
  null,
  '',
  false,
  'false',
]);

/**
 * The member that makes a client use its secret for a token, whatever it authenticates with: a signature with `HS256` and its
 * like, or an encryption whose key is the secret.
 * @param {string} method how the client authenticates, a method that needs no secret or one whose secret a label supplies
 * @param {(member: string) => unknown} held what a member of `signEncOAuth2ClientConfig` holds
 * @returns {string | undefined} the member, or undefined when there is none
 */
function secretUseForTokens(
  method: string,
  held: (member: string) => unknown
): string | undefined {
  const signing: string[] = [...SIGNING_ALGORITHMS];
  if (
    method === 'private_key_jwt' ||
    AUTHENTICATION_WITH_LABELLED_SECRET.has(method)
  ) {
    signing.push('tokenEndpointAuthSigningAlgorithm');
  }
  return (
    signing.find((member) => maySignWithSecret(held(member))) ??
    ENCRYPTION_ALGORITHMS.find(
      (member) =>
        mayEncryptWithSecret(held(member)) &&
        // an ID token is encrypted only where the client says so
        (member !== 'idTokenEncryptionAlgorithm' ||
          !NOT_ENABLED.has(held('idTokenEncryptionEnabled')))
    )
  );
}

/** `secretUseForTokens` for what a client holds once its file is written, read one member after the other. */
async function secretUseAfterWrite(
  method: string,
  property: PropertiesAfterWrite
): Promise<string | undefined> {
  const values = new Map<string, unknown>();
  const read = async (member: string) =>
    values.set(
      member,
      await property('signEncOAuth2ClientConfig', member, false)
    );
  for (const member of [
    ...SIGNING_ALGORITHMS,
    'tokenEndpointAuthSigningAlgorithm',
    ...ENCRYPTION_ALGORITHMS,
  ]) {
    await read(member);
  }
  if (mayEncryptWithSecret(values.get('idTokenEncryptionAlgorithm'))) {
    await read('idTokenEncryptionEnabled');
  }
  return secretUseForTokens(method, (member) => values.get(member));
}

/**
 * Whether a pull knows that the file of a client needs no variable for a secret, because the client signs and encrypts no token
 * with its secret and either authenticates with a key or a certificate (`private_key_jwt`, `tls_client_auth` or
 * `self_signed_tls_client_auth`), or authenticates with `client_secret_basic` or `client_secret_post` and has a Secret Label
 * Identifier, so that the secret mapping of the realm supplies the secret. What decides is what a push of the file decides by
 * (`assertClientHasItsSecret`), so that a push takes the file as it is: what the file states, else what the agent group that it
 * names holds, else what the client inherits. This is stricter than the push in one method: a confidential client with `none`
 * has no key to show, so it keeps its variable. A client that names a group which is not at hand keeps its variable too.
 * @param {object} options the options
 * @param {Record<string, unknown>} options.data the data of the file of the client
 * @param {unknown} options.client the client, as the tenant answered it
 * @param {unknown} options.group Optional. The agent group that the client names, as the tenant holds it
 * @returns {{ label?: string } | undefined} undefined when the file has to name a secret; otherwise the secret label that supplies it, if one does
 */
export function fileNeedsNoSecret({
  data,
  client,
  group,
}: {
  data: Record<string, unknown>;
  client: unknown;
  group?: unknown;
}): { label?: string } | undefined {
  const groupId = agentGroupOfClient(data);
  if (groupId !== undefined && textMemberOf(group, '_id') !== groupId) {
    return undefined;
  }
  const property = (section: string, name: string): unknown => {
    const stated = statedProperty(data, section, name);
    if (stated !== undefined) return stated;
    if (groupId !== undefined) {
      return propertyOfClient(group, section, name).value;
    }
    const answered = propertyOfClient(client, section, name);
    return answered.inherited ? answered.value : undefined;
  };
  const method = textOf(
    property('advancedOAuth2ClientConfig', 'tokenEndpointAuthMethod')
  );
  if (method === undefined) return undefined;
  const label = secretLabelOf(
    method,
    property('coreOAuth2ClientConfig', 'secretLabelIdentifier')
  );
  if (!AUTHENTICATION_WITH_KEY.has(method) && label === undefined) {
    return undefined;
  }
  const use = secretUseForTokens(method, (member) =>
    property('signEncOAuth2ClientConfig', member)
  );
  if (use !== undefined) return undefined;
  return label === undefined ? {} : { label };
}

/**
 * The outcomes of a push with what there is to tell of the objects that were written.
 * @param {PushOutcome[]} outcomes the outcomes of the push
 * @param {ReadonlyMap<string, string>} notices what to tell, by the id of an outcome
 * @returns {PushOutcome[]} the outcomes, each of an object that was written with its notice
 */
export function withNotices(
  outcomes: PushOutcome[],
  notices: ReadonlyMap<string, string>
): PushOutcome[] {
  return outcomes.map((outcome) => {
    const notice = notices.get(outcome.id);
    return notice === undefined || outcome.error
      ? outcome
      : { ...outcome, notices: [notice] };
  });
}

/** The labels that the secret stores of the realm of the state map. The global secret stores are not read. */
async function readMappedSecretLabels(state: State): Promise<Set<string>> {
  const labels = new Set<string>();
  for (const store of await readSecretStores({ globalConfig: false, state })) {
    const type = textMemberOf(ownMemberOf(store, '_type'), '_id');
    if (!canSecretStoreHaveMappings(type)) continue;
    const mappings = await readSecretStoreMappings({
      secretStoreId: textMemberOf(store, '_id'),
      secretStoreTypeId: type,
      globalConfig: false,
      state,
    });
    // an answer that holds no list is not a store without mappings
    if (!Array.isArray(mappings)) {
      throw new FrodoError(
        'Error reading the secret mappings: the answer of the tenant holds no list'
      );
    }
    for (const mapping of mappings) {
      labels.add(textMemberOf(mapping, 'secretId'));
    }
  }
  return labels;
}

/**
 * The check of the secret labels of the clients whose secret a label supplies, against the secret mappings of their realms. The
 * mappings of a realm are read once, and only when a client of it is asked about. A read that fails is not thrown: it is what
 * there is to tell.
 * @param {State} state the state
 * @returns {(parameters: { realm: string; label: string }) => Promise<string | undefined>} what to tell of a label of a realm, or undefined when a secret store of the realm maps it
 */
export function secretLabelCheck(
  state: State
): (parameters: {
  realm: string;
  label: string;
}) => Promise<string | undefined> {
  const realms = new Map<string, Promise<Set<string> | string>>();
  return async ({ realm, label }) => {
    let read = realms.get(realm);
    if (read === undefined) {
      read = inRealm({
        realm,
        state,
        work: () => readMappedSecretLabels(state),
      }).catch((error) => statusWords(error));
      realms.set(realm, read);
    }
    const mapped = await read;
    if (typeof mapped === 'string') {
      return `the secret mappings of the realm could not be read${mapped}, so whether one maps the secret label ${label} of the client is not known`;
    }
    return mapped.has(label)
      ? undefined
      : `no secret store of the realm maps the secret label ${label}: until one does, AM takes the password that the tenant holds for the client, and a new client has none`;
  };
}

/**
 * Refuse a client that needs its secret and is to be written without one: the write replaces the client, and the secret that
 * the tenant holds for it may not survive that. A public client needs none, neither does one that authenticates without a
 * secret and signs and encrypts without it, and neither does one whose secret a label supplies: it has a Secret Label
 * Identifier, authenticates with `client_secret_basic` or `client_secret_post`, and signs and encrypts nothing with its secret.
 * What the client will be once its file is written decides (see `propertiesAfterWrite`); what cannot be told counts as needing
 * the secret.
 * @param {object} options the options
 * @param {Record<string, unknown>} options.client the client that would be sent
 * @param {string} options.path the path of its file
 * @param {string} options.clientId its id
 * @param {string} options.variable the variable that a pull writes for the secret of the client
 * @param {string} options.realm the realm of the client
 * @param {ClientOwner} options.owner what was not written when the client is refused, for the message
 * @param {ClientReader} options.readClient the read of one client, `readOAuth2Client`
 * @param {State} options.state the state
 * @returns {Promise<string | undefined>} the secret label that supplies the secret of a client that is let through because of it
 * @throws {FrodoError} if the client needs a secret and there is none for it, or what decides that cannot be read
 */
export async function assertClientHasItsSecret({
  client,
  path,
  clientId,
  variable,
  realm,
  owner,
  readClient,
  state,
}: {
  client: Record<string, unknown>;
  path: string;
  clientId: string;
  variable: string;
  realm: string;
  owner: ClientOwner;
  readClient: ClientReader;
  state: State;
}): Promise<string | undefined> {
  const core = ownMemberOf(client, 'coreOAuth2ClientConfig');
  if (isObject(core) && textOf(ownMemberOf(core, 'userpassword'))) return;
  const property = propertiesAfterWrite({
    client,
    path,
    clientId,
    realm,
    owner,
    readClient,
    state,
  });
  const type = textOf(await property('coreOAuth2ClientConfig', 'clientType'));
  // only a client that is public for certain is let through for its type
  if (type?.toLowerCase() === 'public') return;
  const method = textOf(
    await property('advancedOAuth2ClientConfig', 'tokenEndpointAuthMethod')
  );
  const withoutSecret = AUTHENTICATION_WITHOUT_SECRET.has(method);
  const label = AUTHENTICATION_WITH_LABELLED_SECRET.has(method)
    ? secretLabelOf(
        method,
        await property('coreOAuth2ClientConfig', 'secretLabelIdentifier', false)
      )
    : undefined;
  const use =
    withoutSecret || label !== undefined
      ? await secretUseAfterWrite(method, property)
      : undefined;
  if ((withoutSecret || label !== undefined) && use === undefined) return label;
  let why = `The file ${path} is of a confidential client and holds no userpassword`;
  if (type === undefined) {
    why = `The file ${path} holds no userpassword, and whether its client needs one cannot be told: it states no clientType, and neither an agent group that it names nor the client of the tenant gives one`;
  } else if (use !== undefined) {
    why += `, and the client signs or encrypts with its secret (${use})`;
    if (label !== undefined) {
      why += ', which its secret label does not supply';
    }
  } else if (method === undefined) {
    why += `, and how it authenticates cannot be told: neither the file, an agent group that it names nor the client of the tenant gives a method, so the default of the platform, which uses the secret, applies`;
  }
  throw new FrodoError(
    `${why}, so the client would be written without its secret: a pull writes "userpassword": "\${${variable}}" there. Nothing was written for the ${owner}.`
  );
}

/** Whether the name of a member says that it holds a secret: a name of the rule of the pull for secrets, or of a key set. */
const holdsSecretByName = (name: string, value: unknown): boolean =>
  isSecretMemberName(name) ||
  isResultSecretName(name, value) ||
  KEY_SET_FIELD_NAMES.has(normalizeName(name));

/**
 * Refuse a file in which a placeholder left a secret empty: a value that is empty at a member that holds a secret, or below one,
 * where the file as it is written holds no empty text. An empty value that the file writes itself is left as it is.
 * @param {unknown} written the data of the file as it is written, before its placeholders were filled
 * @param {unknown} filled the data of the file with its placeholders filled
 * @param {string} path the path of the file, for the message
 * @throws {FrodoError} if a placeholder left a secret empty; the message holds no name and no value
 */
function assertNoEmptySecret(
  written: unknown,
  filled: unknown,
  path: string
): void {
  // a walk with a list of its own: a deeply nested file does not run the engine out of stack
  const rest = [{ written, filled, secret: false }];
  while (rest.length > 0) {
    const { written: before, filled: after, secret } = rest.pop()!;
    if (after === '') {
      if (secret && before !== '') {
        throw new FrodoError(
          `The file ${path} holds a placeholder at a member that holds a secret, and the value for it is empty: nothing was written, so that an empty value does not replace a secret that the tenant holds.`
        );
      }
      continue;
    }
    if (typeof after !== 'object' || after === null) continue;
    for (const [name, member] of Object.entries(after)) {
      rest.push({
        written:
          typeof before === 'object' && before !== null
            ? ownMemberOf(before, name)
            : undefined,
        filled: member,
        secret: secret || holdsSecretByName(name, member),
      });
    }
  }
}

/**
 * What a push of the files of OAuth2 clients looks at besides the placeholders: the file is the whole client (it has no file of
 * its own besides it), and a placeholder must not leave a secret of it empty. Internal: the merges of the clients and of the
 * applications give it to the engine.
 * @param {(client: Record<string, unknown>, path: string) => void} onFile Optional. Told the object and the path of each file that passed
 * @returns {ListCompanions} what the engine is told
 */
export function clientFileChecks(
  onFile?: (client: Record<string, unknown>, path: string) => void
): ListCompanions {
  return {
    ownedFolders: [],
    planOf: (entry) => ({ object: entry, files: [] }),
    readTexts: async ({ object, text, path }) => {
      assertNoEmptySecret(parseAsWritten(text), object, path);
      onFile?.(object, path);
    },
  };
}
