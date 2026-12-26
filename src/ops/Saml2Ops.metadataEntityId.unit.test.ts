/**
 * Run tests
 *
 *        npm run test:only -- src/ops/Saml2Ops.metadataEntityId
 *
 * The server creates a remote SAML2 provider from its metadata, so a metadata that names another entity id than the
 * configuration would create that other provider. Every way that creates one from metadata refuses it before anything is
 * written (https://github.com/rockcarver/frodo-lib/issues/1418).
 *
 * Hermetic: made-up data, a tenant that is an axios adapter.
 */
import { afterEach, describe, expect, it } from '@jest/globals';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import { chainOf, restoreAdapter } from '../test/utils/FileSetTestKit';
import { entityIdsOfMetadata } from './internal/SamlMetadata';
import {
  createSaml2Provider,
  importSaml2Provider,
  importSaml2Providers,
} from './Saml2Ops';

afterEach(restoreAdapter);

const ENTITY_ID = 'https://sp.example.com/saml';
const OTHER_ID = 'https://other.example.com/saml';
const ENTITY_ID64 = Buffer.from(ENTITY_ID).toString('base64url');

const metadataOf = (entityId: string) =>
  `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityId}"><md:SPSSODescriptor/></md:EntityDescriptor>`;

const importData = (metadata: string) =>
  ({
    saml: {
      hosted: {},
      remote: {
        [ENTITY_ID64]: { _id: ENTITY_ID64, entityId: ENTITY_ID },
      },
      metadata: { [ENTITY_ID64]: metadata.split('\n') },
    },
  }) as any;

const tenant = () => {
  const fake = routedTenant({ 'POST *': {}, 'PUT *': {} });
  fake.state.setRealm('alpha');
  return fake;
};

const messages = (error: unknown) =>
  chainOf(error).map((e) => (e as Error).message);

const REFUSED = `The metadata of the provider "${ENTITY_ID}" names another entity id, "${OTHER_ID}": the server would create that provider, so nothing is written.`;

describe('a remote provider whose metadata names another entity id', () => {
  it('is refused by createSaml2Provider, and nothing is sent', async () => {
    const fake = tenant();

    const error = await createSaml2Provider({
      location: 'remote',
      providerData: { entityId: ENTITY_ID } as any,
      metaData: Buffer.from(metadataOf(OTHER_ID)).toString('base64url'),
      state: fake.state,
    }).catch((e) => e);

    expect(messages(error)).toContain(REFUSED);
    expect(fake.requests()).toEqual([]);
  });

  it('is refused by importSaml2Provider: neither created nor updated', async () => {
    const fake = tenant();

    const error = await importSaml2Provider({
      entityId: ENTITY_ID,
      importData: importData(metadataOf(OTHER_ID)),
      options: { deps: false },
      state: fake.state,
    }).catch((e) => e);

    expect(messages(error)).toContain(REFUSED);
    expect(fake.requests()).toEqual([]);
  });

  it('is one failed provider of importSaml2Providers, with and without a result callback', async () => {
    const fake = tenant();
    const failures: unknown[] = [];

    await importSaml2Providers({
      importData: importData(metadataOf(OTHER_ID)),
      options: { deps: false },
      resultCallback: (error) => {
        if (error) failures.push(error);
      },
      state: fake.state,
    });
    const thrown = await importSaml2Providers({
      importData: importData(metadataOf(OTHER_ID)),
      options: { deps: false },
      state: fake.state,
    }).catch((e) => e);

    expect(failures).toHaveLength(1);
    expect(messages(failures[0])).toContain(REFUSED);
    expect(messages(thrown)).toContain(REFUSED);
    expect(fake.requests()).toEqual([]);
  });

  it('is refused when one of several entities of the metadata is another one', async () => {
    const fake = tenant();
    const several = `<EntitiesDescriptor><EntityDescriptor entityID="${ENTITY_ID}"/><EntityDescriptor entityID="${OTHER_ID}"/></EntitiesDescriptor>`;

    const error = await importSaml2Provider({
      entityId: ENTITY_ID,
      importData: importData(several),
      options: { deps: false },
      state: fake.state,
    }).catch((e) => e);

    expect(messages(error)).toContain(REFUSED);
    expect(fake.requests()).toEqual([]);
  });

  it.each([
    ['names the same entity id', metadataOf(ENTITY_ID)],
    ['names no entity id, which the server refuses', '<xml/>'],
  ])('is sent when its metadata %s', async (_what, metadata) => {
    const fake = tenant();

    await importSaml2Providers({
      importData: importData(metadata),
      options: { deps: false },
      state: fake.state,
    });

    expect(fake.requests().map(({ method }) => method)).toEqual([
      'POST',
      'PUT',
    ]);
  });
});

describe('the entity ids that a metadata names', () => {
  it.each([
    ['a prefix and double quotes', metadataOf('a'), ['a']],
    [
      'no prefix, single quotes, blanks and line breaks around the name',
      "<?xml version='1.0'?>\n<EntityDescriptor\n  ID = 'x>y'\n  entityID\n=\n'a'>",
      ['a'],
    ],
    [
      'references and a line break in the value',
      '<EntityDescriptor entityID="https://x/?a=1&amp;b=&#50;&#x33;&lt;\nz">',
      ['https://x/?a=1&b=23< z'],
    ],
    [
      'an element that is only in a comment or a CDATA section',
      '<!-- <EntityDescriptor entityID="no"/> --><a><![CDATA[<EntityDescriptor entityID="no"/>]]></a><EntityDescriptor entityID="a"/>',
      ['a'],
    ],
    [
      'elements and attributes whose names only look like it',
      '<EntityDescriptorX entityID="no"/><EntityDescriptor xml:entityID="no" entityid="no"/><AffiliationDescriptor entityID="no"/>',
      [],
    ],
  ])('are read with %s', (_what, xml, ids) => {
    expect(entityIdsOfMetadata(xml)).toEqual(ids);
  });
});
