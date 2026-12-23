/**
 * Run tests
 *
 *        npm run test:only -- src/ops/Saml2Ops.saml2ProvidersFileSet
 *
 * The read of the entity ids of the SAML2 providers of a realm, which decides which members a circle of trust may have.
 *
 * Hermetic: made-up providers of the sample data, a tenant that is an axios adapter; no tenant, no recording.
 */
import {
  amRealm,
  listAnswer,
  routedTenant,
} from '../test/utils/AgentFamilyKit';
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import { pushCirclesOfTrustConfig } from './CirclesOfTrustOps';
import { readSaml2EntityIds } from './Saml2Ops';
import { readerOf } from '../test/utils/FileSetTestKit';

const STUBS = (realm: string) =>
  `GET ${amRealm(realm)}/realm-config/saml2?_queryFilter=true`;

afterEach(restoreAdapter);

describe('the entity ids of the providers of a realm', () => {
  afterEach(() => {
    delete (Object.prototype as Record<string, unknown>).entityId;
  });

  it('are the ids that the entries of the list hold themselves', async () => {
    const tenant = routedTenant({
      [STUBS('alpha')]: listAnswer(
        { entityId: 'urn:matrix:sp' },
        { entityId: 'urn:zion:sp' }
      ),
    });
    tenant.state.setRealm('alpha');

    await expect(readSaml2EntityIds({ state: tenant.state })).resolves.toEqual([
      'urn:matrix:sp',
      'urn:zion:sp',
    ]);
  });

  it('are not read from the prototype chain: an entry without an id of its own fails the read', async () => {
    (Object.prototype as Record<string, unknown>).entityId = 'urn:evil';
    const tenant = routedTenant({
      [STUBS('alpha')]: listAnswer({ _id: 'x' }, { entityId: 'urn:matrix:sp' }),
    });
    tenant.state.setRealm('alpha');

    await expect(
      readSaml2EntityIds({ state: tenant.state })
    ).rejects.toThrow('saml2 entity ids');
  });

  it.each([
    ['is not an object', 'urn:matrix:sp'],
    ['holds an id that is no text', { entityId: 7 }],
  ])('fails the read for an entry that %s', async (_what, entry) => {
    const tenant = routedTenant({ [STUBS('alpha')]: listAnswer(entry) });
    tenant.state.setRealm('alpha');

    await expect(
      readSaml2EntityIds({ state: tenant.state })
    ).rejects.toThrow('saml2 entity ids');
  });

  it('lets no member that only the prototype chain names into a circle of trust', async () => {
    (Object.prototype as Record<string, unknown>).entityId = 'urn:evil';
    const tenant = routedTenant({
      [STUBS('alpha')]: listAnswer({ _id: 'x' }, { entityId: 'urn:matrix:sp' }),
    });

    const outcomes = await pushCirclesOfTrustConfig({
      reader: readerOf({
        'realms/alpha/realm-config/saml/COT/zion.json': JSON.stringify({
          _id: 'zion',
          trustedProviders: ['urn:evil|saml2', 'urn:matrix:sp|saml2'],
        }),
      }),
      state: tenant.state,
    });

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].error).toBeDefined();
    expect(tenant.requests().filter(({ method }) => method !== 'GET')).toEqual(
      []
    );
  });
});
