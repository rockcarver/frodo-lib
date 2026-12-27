/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Sources/SamlEntities
 *
 * The source of the hosted SAML 2.0 entities of a realm: one record for each
 * entity and role, from the configuration of the provider and from the metadata
 * that the platform exports. Hermetic: the reads are functions of the test, and
 * the certificates are made while it runs.
 */
import StateImpl from '../../../shared/State';
import {
  testCertificate,
  testMetadata,
  testProvider,
  testStub,
} from '../../../test/utils/SecuritySamlKit';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import {
  readSamlEntitiesSecuritySource,
  samlSubjectsOf,
  type SamlEntityReaders,
} from './SamlEntities';

const state = (deploymentType = 'cloud', realm = 'alpha') =>
  StateImpl({
    deploymentType,
    realm,
    host: 'https://example.invalid/am',
  });

const RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
const SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const OAEP = 'http://www.w3.org/2001/04/xmlenc#rsa-oaep-mgf1p';

interface Entity {
  stub: ReturnType<typeof testStub>;
  provider?: unknown;
  metadata?: unknown;
}

const readers = (
  entities: Entity[]
): SamlEntityReaders & { asked: string[] } => {
  const asked: string[] = [];
  const byId = (id: string) =>
    entities.find((entity) => entity.stub._id === id);
  return {
    asked,
    readStubs: (async () => entities.map((entity) => entity.stub)) as never,
    readProvider: (async ({ entityId64 }) => {
      asked.push(`provider ${Buffer.from(entityId64, 'base64url')}`);
      const answer = byId(entityId64).provider;
      if (answer instanceof Error) throw answer;
      return answer;
    }) as SamlEntityReaders['readProvider'],
    readMetadata: (async ({ entityId }) => {
      asked.push(`metadata ${entityId}`);
      const answer = entities.find(
        (entity) => entity.stub.entityId === entityId
      ).metadata;
      if (answer instanceof Error) throw answer;
      return answer;
    }) as SamlEntityReaders['readMetadata'],
  };
};

let rsa: string;
let ec: string;
let dsa: string;
let ed25519: string;
beforeAll(async () => {
  [rsa, ec, dsa, ed25519] = await Promise.all(
    (['rsa', 'ec', 'dsa', 'ed25519'] as const).map(testCertificate)
  );
}, 60000);

const hosted = (): Entity => ({
  stub: testStub('https://idp.test', ['identityProvider', 'serviceProvider']),
  provider: testProvider('https://idp.test', {
    identityProvider: {
      signingAlgorithm: [RSA_SHA1],
      digestAlgorithm: [],
      encryptionAlgorithm: [OAEP],
    },
    serviceProvider: {},
  }),
  metadata: testMetadata('https://idp.test', [
    {
      descriptor: 'IDPSSODescriptor',
      signing: rsa,
      encryption: ec,
      digestMethods: [SHA256],
    },
    {
      descriptor: 'SPSSODescriptor',
      signing: ec,
      encryption: rsa,
      encryptionMethods: [OAEP],
    },
  ]),
});

describe('the records of the hosted entities', () => {
  it('are one for each entity and role, with the key types and the algorithms of the role', async () => {
    const records = await readSamlEntitiesSecuritySource(
      { state: state() },
      readers([hosted()])
    );
    expect(records).toEqual([
      {
        _id: 'identityProvider https://idp.test',
        entityId: 'https://idp.test',
        role: 'identityProvider',
        signingAlgorithms: [RSA_SHA1],
        digestAlgorithms: [SHA256],
        encryptionAlgorithms: [OAEP],
        signingKeyTypes: ['RSA'],
        encryptionKeyTypes: ['EC'],
      },
      {
        _id: 'serviceProvider https://idp.test',
        entityId: 'https://idp.test',
        role: 'serviceProvider',
        signingAlgorithms: [],
        // the digest inside an encryption method is a part of the encryption
        digestAlgorithms: [],
        encryptionAlgorithms: [OAEP],
        signingKeyTypes: ['EC'],
        encryptionKeyTypes: ['RSA'],
      },
    ]);
  });

  it('name the type of each key: RSA, EC, OKP and DSA', async () => {
    const entity: Entity = {
      stub: testStub('a', ['serviceProvider']),
      provider: testProvider('a', { serviceProvider: {} }),
      metadata: testMetadata('a', [
        { descriptor: 'SPSSODescriptor', signing: dsa, encryption: ed25519 },
      ]),
    };
    const [record] = await readSamlEntitiesSecuritySource(
      { state: state() },
      readers([entity])
    );
    expect(record.signingKeyTypes).toEqual(['DSA']);
    expect(record.encryptionKeyTypes).toEqual(['OKP']);
  });

  it('leave out the remote entities and read nothing of them', async () => {
    const reads = readers([
      { stub: testStub('partner', ['serviceProvider'], 'remote') },
      hosted(),
    ]);
    const records = await readSamlEntitiesSecuritySource(
      { state: state() },
      reads
    );
    expect(records.map((record) => record.entityId)).toEqual([
      'https://idp.test',
      'https://idp.test',
    ]);
    expect(reads.asked).toEqual([
      'provider https://idp.test',
      'metadata https://idp.test',
    ]);
  });

  it('give a description of the metadata that no role of the list has to the identity provider', async () => {
    const entity: Entity = {
      stub: testStub('a', ['identityProvider', 'serviceProvider']),
      provider: testProvider('a', {
        identityProvider: {},
        serviceProvider: {},
      }),
      metadata: testMetadata('a', [
        { descriptor: 'IDPSSODescriptor' },
        { descriptor: 'SPSSODescriptor' },
        { descriptor: 'AttributeAuthorityDescriptor', signing: rsa },
      ]),
    };
    const records = await readSamlEntitiesSecuritySource(
      { state: state() },
      readers([entity])
    );
    expect(records.map((record) => record.signingKeyTypes)).toEqual([
      ['RSA'],
      [],
    ]);
  });

  it('list the subjects of the entities from the list alone, hosted ones only', () => {
    expect(
      samlSubjectsOf([
        testStub('a', ['identityProvider', 'serviceProvider']),
        testStub('b', ['serviceProvider'], 'remote'),
        testStub('c c', ['attributeQueryProvider']),
      ])
    ).toEqual([
      'identityProvider a',
      'serviceProvider a',
      'attributeQueryProvider c c',
    ]);
  });
});

describe('a source that cannot be read', () => {
  const read = (
    entities: Entity[],
    where: ReturnType<typeof state> = state()
  ) => readSamlEntitiesSecuritySource({ state: where }, readers(entities));
  const failing = (status: number) =>
    Object.assign(new Error('MARKER'), { response: { status } });

  it('is one entity that cannot be read, with its status and nothing else of the answer', async () => {
    const good = hosted();
    const bad: Entity = {
      stub: testStub('b', ['serviceProvider']),
      provider: testProvider('b', { serviceProvider: {} }),
      metadata: failing(500),
    };
    await expect(read([good, bad])).rejects.toThrow(
      'Error reading security SAML entity 2 (HTTP 500)'
    );
    await expect(read([{ ...good, provider: failing(404) }])).rejects.toThrow(
      'Error reading security SAML entity 1 (HTTP 404)'
    );
  });

  it('refuses the metadata of another entity that describes the same roles', async () => {
    const entity = hosted();
    const other = entity.metadata.replace(
      'entityID="https://idp.test"',
      'entityID="https://other.test"'
    );
    expect(other).not.toBe(entity.metadata);
    await expect(read([{ ...entity, metadata: other }])).rejects.toThrow(
      'the metadata is of another entity'
    );
  });

  it.each<[string, (entity: Entity) => Entity]>([
    [
      'the metadata of another entity',
      (entity) => ({ ...entity, metadata: testMetadata('other', []) }),
    ],
    [
      'metadata that is a page',
      (entity) => ({ ...entity, metadata: '<html>sign in</html>' }),
    ],
    [
      'metadata that does not describe a role of the entity',
      (entity) => ({
        ...entity,
        metadata: testMetadata('https://idp.test', [
          { descriptor: 'IDPSSODescriptor' },
        ]),
      }),
    ],
    [
      'a certificate that is none',
      (entity) => ({
        ...entity,
        metadata: testMetadata('https://idp.test', [
          { descriptor: 'IDPSSODescriptor', signing: 'AAAA' },
          { descriptor: 'SPSSODescriptor' },
        ]),
      }),
    ],
    [
      'a certificate that is no base64',
      (entity) => ({
        ...entity,
        metadata: testMetadata('https://idp.test', [
          { descriptor: 'IDPSSODescriptor', signing: '!!!!' },
          { descriptor: 'SPSSODescriptor' },
        ]),
      }),
    ],
    [
      'a provider of another entity',
      (entity) => ({
        ...entity,
        provider: testProvider('other', {
          identityProvider: {},
          serviceProvider: {},
        }),
      }),
    ],
    [
      'a provider without the role of the list',
      (entity) => ({
        ...entity,
        provider: testProvider('https://idp.test', { identityProvider: {} }),
      }),
    ],
    [
      'algorithms that are no list of texts',
      (entity) => ({
        ...entity,
        provider: testProvider('https://idp.test', {
          identityProvider: { signingAlgorithm: [1] },
          serviceProvider: {},
        }),
      }),
    ],
    [
      'a provider that is no object',
      (entity) => ({ ...entity, provider: 'x' }),
    ],
  ])('%s', async (_name, change) => {
    await expect(read([change(hosted())])).rejects.toThrow(
      /^Error reading security SAML entit/
    );
  });

  it.each<[string, unknown]>([
    ['a list that is no list', {}],
    ['an entry that is no object', ['x']],
    [
      'an entry without an entity id',
      [{ ...testStub('a', ['x']), entityId: 1 }],
    ],
    ['an entry without an id', [{ ...testStub('a', ['x']), _id: '' }]],
    ['an entry without roles', [{ ...testStub('a', []), roles: undefined }]],
    ['an entry with no role', [testStub('a', [])]],
    ['a role that is no text', [{ ...testStub('a', []), roles: [1] }]],
    [
      'a location that is neither',
      [{ ...testStub('a', ['x']), location: 'x' }],
    ],
  ])('is %s', async (_name, stubs) => {
    await expect(
      readSamlEntitiesSecuritySource(
        { state: state() },
        { ...readers([]), readStubs: (async () => stubs) as never }
      )
    ).rejects.toThrow(/^Error reading security SAML entities/);
  });

  it('is not offered in the root realm of a Cloud deployment that refuses the list', async () => {
    const refused = {
      ...readers([]),
      readStubs: (async () => {
        throw new FrodoError(
          'Error reading saml2 provider stubs',
          failing(403)
        );
      }) as never,
    };
    await expect(
      readSamlEntitiesSecuritySource({ state: state('cloud', '/') }, refused)
    ).rejects.toThrow(SecuritySourceNotApplicableError);
    await expect(
      readSamlEntitiesSecuritySource({ state: state() }, refused)
    ).rejects.toThrow('Error reading security SAML entities (HTTP 403)');
  });
});
