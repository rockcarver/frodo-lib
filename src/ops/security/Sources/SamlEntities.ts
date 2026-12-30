import { X509Certificate } from 'node:crypto';
import { getProvider } from '../../../api/Saml2Api';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import {
  getSaml2ProviderMetadata,
  readSaml2ProviderStubs,
} from '../../Saml2Ops';
import { securityOwnMember } from '../Safety';
import { securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';
import {
  readSamlMetadata,
  SamlMetadataError,
  type SamlMetadata,
  type SamlRoleMetadata,
} from './SamlMetadata';

/** The most entities of a realm that the source reads, and the most hosted ones: each takes two requests. */
const MAX_ENTITIES = 5000;
const MAX_HOSTED = 1000;
/** The longest entity id, role and algorithm. */
const MAX_ENTITY_ID = 4096;
const MAX_ROLE = 64;
const MAX_ROLES = 16;
const MAX_ALGORITHM = 512;
const MAX_ALGORITHMS = 100;

const READ_ERROR = 'Error reading security SAML entities';
const entityError = (position: number): string =>
  `Error reading security SAML entity ${position}`;

/** The roles whose section of the configuration names algorithms, and whose description the metadata must hold. */
const CONFIGURED_ROLES = ['identityProvider', 'serviceProvider'];

/** The role that an element of the metadata describes. */
const ROLE_OF_ELEMENT: ReadonlyMap<string, string> = new Map([
  ['IDPSSODescriptor', 'identityProvider'],
  ['SPSSODescriptor', 'serviceProvider'],
  ['AttributeAuthorityDescriptor', 'attributeAuthority'],
  ['AuthnAuthorityDescriptor', 'authnAuthority'],
  ['PDPDescriptor', 'xacmlPolicyDecisionPoint'],
]);

/** The type of key of a certificate, as the policy and the published keys name it. */
const KEY_TYPES: ReadonlyMap<string, string> = new Map([
  ['rsa', 'RSA'],
  ['rsa-pss', 'RSA'],
  ['ec', 'EC'],
  ['ed25519', 'OKP'],
  ['ed448', 'OKP'],
  ['x25519', 'OKP'],
  ['x448', 'OKP'],
  ['dsa', 'DSA'],
  ['dh', 'DH'],
]);

/**
 * What the source derives of one role of one hosted SAML 2.0 entity of a realm:
 * the algorithms that its configuration and its metadata name, and the types of
 * the keys of the certificates that it publishes.
 */
export interface SecuritySamlEntity {
  /** `<role> <entityId>`. */
  _id: string;
  entityId: string;
  role: string;
  signingAlgorithms: string[];
  digestAlgorithms: string[];
  encryptionAlgorithms: string[];
  signingKeyTypes: string[];
  encryptionKeyTypes: string[];
}

/** The reads of the source, replaced in tests. */
export interface SamlEntityReaders {
  readStubs: typeof readSaml2ProviderStubs;
  readProvider: typeof getProvider;
  readMetadata: typeof getSaml2ProviderMetadata;
}

/** A reason that an answer cannot be used, which is a sentence that names no value. */
class EntityProblem extends Error {}

const refuse = (reason: string): never => {
  throw new EntityProblem(reason);
};

/** An answer is derived or refused with a fixed text, never skipped. */
function derived<T>(what: string, derive: () => T): T {
  try {
    return derive();
  } catch (error) {
    throw new FrodoError(
      error instanceof EntityProblem || error instanceof SamlMetadataError
        ? `${what}: ${error.message}`
        : `${what}: the answer cannot be read`
    );
  }
}

/** The text of a member of an answer. */
function textOf(holder: unknown, member: string, max: number): string {
  const value = securityOwnMember(holder, member);
  if (typeof value !== 'string' || value === '' || value.length > max)
    refuse(`there is no usable ${member}`);
  return value as string;
}

/** The entries of a list of an answer, each read as a value that the list holds itself. */
function entriesOf(list: unknown, what: string, max: number): unknown[] {
  if (!Array.isArray(list)) refuse(`the ${what}s are not a list`);
  const entries = list as unknown[];
  if (entries.length > max) refuse(`there are more than ${max} ${what}s`);
  return Array.from({ length: entries.length }, (_, index) => {
    if (!Object.hasOwn(entries, index)) refuse(`a ${what} is missing`);
    return securityOwnMember(entries, String(index));
  });
}

/** The entity of one entry of the list of providers of a realm. */
interface HostedEntity {
  /** The id that the platform reads the provider by. */
  id: string;
  entityId: string;
  roles: string[];
}

function hostedEntities(stubs: unknown): HostedEntity[] {
  return derived(READ_ERROR, () => {
    const entities: HostedEntity[] = [];
    const list = entriesOf(structuredClone(stubs), 'entity', MAX_ENTITIES);
    for (const stub of list) {
      if (stub === null || typeof stub !== 'object' || Array.isArray(stub))
        refuse('an entry of the list is not an object');
      const location = securityOwnMember(stub, 'location');
      if (location !== 'hosted' && location !== 'remote')
        refuse('an entry of the list is neither hosted nor remote');
      const entityId = textOf(stub, 'entityId', MAX_ENTITY_ID);
      const id = textOf(stub, '_id', MAX_ENTITY_ID * 2);
      const roles = entriesOf(
        securityOwnMember(stub, 'roles'),
        'role',
        MAX_ROLES
      ).map((role) => {
        if (typeof role !== 'string' || role === '' || role.length > MAX_ROLE)
          refuse('a role of an entry is not a usable text');
        return role as string;
      });
      if (!roles.length) refuse('an entry of the list has no role');
      if (location === 'hosted')
        entities.push({ id, entityId, roles: [...new Set(roles)] });
    }
    if (entities.length > MAX_HOSTED)
      refuse(`there are more than ${MAX_HOSTED} hosted entities`);
    return entities;
  });
}

const subjectId = (role: string, entityId: string): string =>
  `${role} ${entityId}`;

/**
 * The subjects of a list of providers: one for each role of each hosted entity,
 * as the records of the source name them. A lister of the source takes them
 * from the list alone.
 *
 * @internal
 * @param stubs - The answer of a read of the list of providers.
 * @returns The subject ids.
 * @throws FrodoError if the list cannot be read.
 */
export function samlSubjectsOf(stubs: unknown): string[] {
  return [
    ...new Set(
      hostedEntities(stubs).flatMap((entity) =>
        entity.roles.map((role) => subjectId(role, entity.entityId))
      )
    ),
  ];
}

function roleOf(description: SamlRoleMetadata): string | undefined {
  if (description.element !== 'RoleDescriptor')
    return ROLE_OF_ELEMENT.get(description.element);
  const type = description.type ?? '';
  if (type.includes('AttributeQuery')) return 'attributeQueryProvider';
  if (type.includes('XACMLAuthzDecisionQuery'))
    return 'xacmlPolicyEnforcementPoint';
  return undefined;
}

/** The algorithms that the configuration of a role of a provider names. */
function configuredAlgorithms(
  provider: unknown,
  role: string
): Record<'signing' | 'digest' | 'encryption', string[]> {
  if (!CONFIGURED_ROLES.includes(role))
    return { signing: [], digest: [], encryption: [] };
  const object = (value: unknown, what: string): object | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'object' || Array.isArray(value))
      refuse(`the ${what} of the provider is not an object`);
    return value as object;
  };
  const section = object(securityOwnMember(provider, role), 'role');
  if (!section) refuse(`the provider has no ${role}`);
  const algorithms = object(
    securityOwnMember(
      object(
        securityOwnMember(
          object(
            securityOwnMember(section, 'assertionContent'),
            'assertion content'
          ),
          'signingAndEncryption'
        ),
        'signing and encryption'
      ),
      'secretIdAndAlgorithms'
    ),
    'algorithms'
  );
  const list = (member: string): string[] => {
    const value = securityOwnMember(algorithms, member);
    if (value === undefined || value === null) return [];
    return entriesOf(value, 'algorithm', MAX_ALGORITHMS).map((algorithm) => {
      if (
        typeof algorithm !== 'string' ||
        algorithm === '' ||
        algorithm.length > MAX_ALGORITHM
      )
        refuse('an algorithm of the provider is not a usable text');
      return algorithm as string;
    });
  };
  return {
    signing: list('signingAlgorithm'),
    digest: list('digestAlgorithm'),
    encryption: list('encryptionAlgorithm'),
  };
}

/** The type of the key of a certificate that the metadata holds as base64 text. */
function keyTypeOf(certificate: string): string {
  let type: string | undefined;
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(certificate)) {
    try {
      type = new X509Certificate(Buffer.from(certificate, 'base64')).publicKey
        .asymmetricKeyType;
    } catch {
      // refused below, with the fixed text
    }
  }
  if (!type) refuse('a certificate of the metadata cannot be read');
  return KEY_TYPES.get(type) ?? type.toUpperCase();
}

const sorted = (values: string[]): string[] => [...new Set(values)].sort();

/** The records of one hosted entity, one for each of its roles. */
function deriveEntity(
  entity: HostedEntity,
  provider: unknown,
  metadata: SamlMetadata
): SecuritySamlEntity[] {
  if (securityOwnMember(provider, 'entityId') !== entity.entityId)
    refuse('the provider is of another entity');
  if (metadata.entityId !== entity.entityId)
    refuse('the metadata is of another entity');
  // a description that no role of the list has belongs to the identity provider when there is one
  const unlisted = metadata.roles.filter(
    (description) => !entity.roles.includes(roleOf(description))
  );
  return entity.roles.map((role) => {
    const own = metadata.roles.filter(
      (description) => roleOf(description) === role
    );
    if (!own.length && CONFIGURED_ROLES.includes(role))
      refuse(`the metadata does not describe the ${role} of the entity`);
    const described =
      role === 'identityProvider' || !entity.roles.includes('identityProvider')
        ? [...own, ...unlisted]
        : own;
    const configured = configuredAlgorithms(provider, role);
    return {
      _id: subjectId(role, entity.entityId),
      entityId: entity.entityId,
      role,
      signingAlgorithms: sorted([
        ...configured.signing,
        ...metadata.signingAlgorithms,
        ...described.flatMap((entry) => entry.signingAlgorithms),
      ]),
      digestAlgorithms: sorted([
        ...configured.digest,
        ...metadata.digestAlgorithms,
        ...described.flatMap((entry) => entry.digestAlgorithms),
      ]),
      encryptionAlgorithms: sorted([
        ...configured.encryption,
        ...described.flatMap((entry) => entry.encryptionAlgorithms),
      ]),
      signingKeyTypes: sorted(
        described.flatMap((entry) => entry.signingCertificates).map(keyTypeOf)
      ),
      encryptionKeyTypes: sorted(
        described
          .flatMap((entry) => entry.encryptionCertificates)
          .map(keyTypeOf)
      ),
    };
  });
}

/**
 * The hosted SAML 2.0 entities of the realm of the state, as the security source
 * reads them: the list of the providers, and of each hosted one its
 * configuration and the metadata that the platform exports, which shows the
 * effective values. A remote entity is left out: its metadata says what the
 * partner accepts. One entity that cannot be read makes the source unreadable.
 *
 * @internal
 * @param options - The state view of the realm.
 * @param readers - The reads; the library's own when left out.
 * @returns One derived record for each hosted entity and role, in the order of the list.
 * @throws SecuritySourceNotApplicableError in the root realm of Cloud when the list is refused.
 * @throws FrodoError if the list or an entity cannot be read.
 */
export async function readSamlEntitiesSecuritySource(
  { state }: { state: State },
  readers: SamlEntityReaders = {
    readStubs: readSaml2ProviderStubs,
    readProvider: getProvider,
    readMetadata: getSaml2ProviderMetadata,
  }
): Promise<SecuritySamlEntity[]> {
  let stubs: unknown;
  try {
    stubs = await readers.readStubs({ state });
  } catch (error) {
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure(READ_ERROR, error)
    );
  }
  const records = new Map<string, SecuritySamlEntity>();
  for (const [index, entity] of hostedEntities(stubs).entries()) {
    const what = entityError(index + 1);
    let provider: unknown;
    let document: unknown;
    try {
      provider = await readers.readProvider({
        location: 'hosted',
        entityId64: entity.id,
        state,
      });
      document = await readers.readMetadata({
        entityId: entity.entityId,
        state,
      });
    } catch (error) {
      throw securityReadFailure(what, error);
    }
    for (const record of derived(what, () =>
      deriveEntity(
        entity,
        structuredClone(provider),
        readSamlMetadata(document)
      )
    ))
      records.set(record._id, record);
  }
  return [...records.values()];
}
