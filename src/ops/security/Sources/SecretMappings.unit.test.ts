/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Sources/SecretMappings
 *
 * The source of the secret mappings of the secret stores of a realm, and the
 * table that says from the label of a mapping what the mapped key is used for.
 * The labels are those of the documentation of Ping (the secret labels of
 * Advanced Identity Cloud and the default mappings of PingAM). Hermetic: the
 * reads are functions of the test.
 */
import StateImpl from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import { classifySecretLabel, secretKeyTypes } from './SecretLabels';
import {
  readSecretMappingsSecuritySource,
  readSecretMappingTargetsSecuritySource,
  type SecretMappingReaders,
  type SecretMappingTargetReaders,
} from './SecretMappings';

const state = (deploymentType = 'cloud', realm = 'alpha') =>
  StateImpl({
    deploymentType,
    realm,
    host: 'https://example.invalid/am',
  });

const ESV = {
  _id: 'ESV',
  _type: { _id: 'GoogleSecretManagerSecretStoreProvider' },
};
const store = (id: string, type: string) => ({ _id: id, _type: { _id: type } });
const mapping = (secretId: unknown) => ({
  _id: secretId,
  secretId,
  aliases: ['esv-marker-alias'],
});

const readers = (
  stores: unknown,
  mappings: Record<string, unknown> = {}
): SecretMappingReaders & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    readStores: (async () => stores) as never,
    readMappings: (async ({ secretStoreId }) => {
      asked.push(secretStoreId);
      const answer = mappings[secretStoreId];
      if (answer instanceof Error) throw answer;
      return answer ?? [];
    }) as SecretMappingReaders['readMappings'],
  };
};

describe('what a label says of its key', () => {
  it.each<[string, string, string]>([
    // the signing keys of the OAuth 2.0 provider
    ['am.services.oauth2.oidc.signing.RSA', 'signing', 'rsa'],
    ['am.services.oauth2.oidc.signing.ES384', 'signing', 'ec'],
    ['am.services.oauth2.oidc.signing.EDDSA', 'signing', 'eddsa'],
    ['am.services.oauth2.stateless.signing.ES512', 'signing', 'ec'],
    ['am.services.oauth2.stateless.signing.HMAC', 'signing', 'hmac'],
    ['am.services.oauth2.jwt.authenticity.signing', 'signing', 'hmac'],
    ['am.services.iot.jwt.issuer.signing', 'signing', 'hmac'],
    [
      'am.applications.agents.remote.consent.request.signing.ES256',
      'signing',
      'ec',
    ],
    [
      'am.services.oauth2.remote.consent.response.signing.RSA',
      'signing',
      'rsa',
    ],
    ['am.global.services.oauth2.oidc.agent.idtoken.signing', 'signing', 'rsa'],
    ['am.global.services.session.clientbased.signing.ES256', 'signing', 'ec'],
    ['am.global.services.session.clientbased.signing', 'signing', 'asymmetric'],
    ['am.authn.authid.signing.HMAC', 'signing', 'hmac'],
    [
      'am.authentication.nodes.persistentcookie.myCookie.signing',
      'signing',
      'hmac',
    ],
    [
      'am.default.authentication.nodes.persistentcookie.signing',
      'signing',
      'hmac',
    ],
    [
      'am.default.authentication.modules.persistentcookie.signing',
      'signing',
      'hmac',
    ],
    // SAML 2.0
    ['am.services.saml2.metadata.signing.RSA', 'signing', 'rsa'],
    [
      'am.default.applications.federation.entity.providers.saml2.idp.signing',
      'signing',
      'asymmetric',
    ],
    [
      'am.default.applications.federation.entity.providers.saml2.sp.encryption',
      'encryption',
      'rsa',
    ],
    [
      'am.applications.federation.entity.providers.saml2.mySecrets.signing',
      'signing',
      'asymmetric',
    ],
    [
      'am.applications.federation.entity.providers.saml2.my.dotted.id.encryption',
      'encryption',
      'asymmetric',
    ],
    [
      'am.global.services.saml2.client.storage.jwt.encryption',
      'encryption',
      'aes',
    ],
    // encryption keys
    ['am.services.oauth2.oidc.decryption.RSA1.5', 'encryption', 'rsa'],
    ['am.services.oauth2.oidc.decryption.RSA.OAEP.256', 'encryption', 'rsa'],
    [
      'am.services.oauth2.remote.consent.request.encryption',
      'encryption',
      'rsa',
    ],
    [
      'am.services.oauth2.remote.consent.response.decryption',
      'encryption',
      'rsa',
    ],
    [
      'am.authentication.nodes.persistentcookie.encryption',
      'encryption',
      'rsa',
    ],
    [
      'am.default.authentication.modules.persistentcookie.encryption',
      'encryption',
      'rsa',
    ],
    [
      'am.global.services.session.clientbased.encryption.RSA',
      'encryption',
      'rsa',
    ],
    ['am.global.services.session.clientbased.encryption', 'encryption', 'rsa'],
    [
      'am.global.services.session.clientbased.encryption.AES',
      'encryption',
      'aes',
    ],
    ['am.services.oauth2.stateless.token.encryption', 'encryption', 'aes'],
    ['am.authn.trees.transientstate.encryption', 'encryption', 'aes'],
    ['am.services.uma.pct.encryption', 'encryption', 'aes'],
    ['am.services.authenticatoroath.encryption', 'encryption', 'rsa'],
    ['am.services.devicebinding.encryption', 'encryption', 'rsa'],
    // the public keys of a client
    [
      'am.applications.oauth2.client.app1.jwt.public.key',
      'signing',
      'asymmetric',
    ],
    [
      'am.applications.oauth2.client.app1.id.token.enc.public.key',
      'encryption',
      'asymmetric',
    ],
    // secrets and certificates that are no signing or encryption key
    ['am.applications.oauth2.client.app1.secret', 'other', 'unknown'],
    ['am.services.pingone.worker.w1.clientsecret', 'other', 'unknown'],
    ['am.authentication.nodes.otp.mail.n1.password', 'other', 'unknown'],
    [
      'am.applications.oauth2.client.app1.mtls.trusted.cert',
      'other',
      'unknown',
    ],
    ['am.services.oauth2.provider.hash.salt.secret', 'other', 'unknown'],
    ['am.global.services.secrets.pem.decryption', 'other', 'unknown'],
    ['am.services.oauth2.tls.client.cert.authentication', 'other', 'unknown'],
    // a label that the documentation gives no algorithm for
    ['am.services.oauth2.oidc.rp.idtoken.encryption', 'encryption', 'unknown'],
    [
      'am.services.oauth2.oidc.rp.jwt.authenticity.signing',
      'signing',
      'unknown',
    ],
    ['am.services.selfservice.token.signing', 'signing', 'unknown'],
    // a label of an unheard-of name still says what its ending says
    ['am.services.new.thing.signing.RSA', 'signing', 'rsa'],
    ['am.services.new.thing.signing', 'signing', 'unknown'],
    ['am.services.new.thing', 'unknown', 'unknown'],
    ['__proto__', 'unknown', 'unknown'],
    ['constructor', 'unknown', 'unknown'],
  ])('%s', (label, purpose, family) => {
    expect(classifySecretLabel(label)).toEqual({ purpose, family });
  });

  it.each<[string, string, string[]]>([
    ['am.services.oauth2.oidc.signing.RSA', 'signing', ['RSA']],
    ['am.services.oauth2.oidc.signing.ES256', 'signing', ['EC']],
    ['am.services.oauth2.oidc.signing.EDDSA', 'signing', ['OKP']],
    [
      'am.default.applications.federation.entity.providers.saml2.idp.signing',
      'signing',
      ['RSA', 'EC', 'OKP', 'DSA'],
    ],
    [
      'am.applications.federation.entity.providers.saml2.a.encryption',
      'encryption',
      ['RSA', 'EC', 'OKP', 'DH'],
    ],
    ['am.services.oauth2.stateless.signing.HMAC', 'signing', []],
    ['am.services.uma.pct.encryption', 'encryption', []],
    ['am.services.new.thing.signing', 'signing', []],
  ])(
    'names the types that the key of %s can be of',
    (label, purpose, types) => {
      const said = classifySecretLabel(label);
      expect(said.purpose).toBe(purpose);
      expect(secretKeyTypes(said)).toEqual(types);
    }
  );

  it('judges a long label quickly', () => {
    const started = Date.now();
    for (const label of [
      `am.applications.federation.entity.providers.saml2.${'a.'.repeat(5000)}x`,
      `am.services.${'signing.'.repeat(5000)}x`,
    ])
      classifySecretLabel(label);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('the records of the secret mappings', () => {
  it('are one for each store and label, with what the label says, and no alias', async () => {
    const reads = readers([ESV], {
      ESV: [
        mapping('am.services.oauth2.oidc.signing.RSA'),
        mapping('am.services.oauth2.stateless.signing.HMAC'),
      ],
    });
    const records = await readSecretMappingsSecuritySource(
      { state: state() },
      reads
    );
    expect(records).toEqual([
      {
        _id: 'ESV/am.services.oauth2.oidc.signing.RSA',
        label: 'am.services.oauth2.oidc.signing.RSA',
        store: 'ESV',
        purpose: 'signing',
        family: 'rsa',
        keyTypes: ['RSA'],
      },
      {
        _id: 'ESV/am.services.oauth2.stateless.signing.HMAC',
        label: 'am.services.oauth2.stateless.signing.HMAC',
        store: 'ESV',
        purpose: 'signing',
        family: 'hmac',
        keyTypes: [],
      },
    ]);
    expect(JSON.stringify(records)).not.toContain('marker');
  });

  it('count the labels that the library cannot judge, and only those', async () => {
    const counts: number[] = [];
    await readSecretMappingsSecuritySource(
      { state: state(), onUnknownLabels: (count) => counts.push(count) },
      readers([ESV], {
        ESV: [
          mapping('am.services.oauth2.oidc.signing.RSA'),
          mapping('am.applications.oauth2.client.a.secret'),
          mapping('am.services.oauth2.oidc.rp.idtoken.encryption'),
          mapping('am.something.else'),
        ],
      })
    );
    expect(counts).toEqual([2]);
  });

  it('tells nobody of a read that fails, and an observer that throws changes nothing', async () => {
    const counts: number[] = [];
    await expect(
      readSecretMappingsSecuritySource(
        { state: state(), onUnknownLabels: (count) => counts.push(count) },
        readers([ESV], { ESV: new Error('down') })
      )
    ).rejects.toThrow('Error reading security secret mappings');
    expect(counts).toEqual([]);
    await expect(
      readSecretMappingsSecuritySource(
        {
          state: state(),
          onUnknownLabels: () => {
            throw new Error('observer');
          },
        },
        readers([ESV], { ESV: [mapping('am.something.else')] })
      )
    ).resolves.toHaveLength(1);
  });

  it('of a deployment with several stores are read for each store that can hold mappings', async () => {
    const reads = readers(
      [
        store('default-keystore', 'KeyStoreSecretStore'),
        store('default-passwords-store', 'FileSystemSecretStore'),
        store('env', 'EnvironmentAndSystemPropertySecretStore'),
        store('hsm', 'HsmSecretStore'),
      ],
      {
        'default-keystore': [mapping('am.services.oauth2.oidc.signing.RSA')],
        hsm: [mapping('am.services.oauth2.oidc.signing.RSA')],
      }
    );
    const records = await readSecretMappingsSecuritySource(
      { state: state('forgeops') },
      reads
    );
    expect(reads.asked).toEqual(['default-keystore', 'hsm']);
    expect(records.map((record) => record._id)).toEqual([
      'default-keystore/am.services.oauth2.oidc.signing.RSA',
      'hsm/am.services.oauth2.oidc.signing.RSA',
    ]);
  });

  it('of stores that share a name are one record for each label', async () => {
    const records = await readSecretMappingsSecuritySource(
      { state: state('classic') },
      readers(
        [store('keys', 'KeyStoreSecretStore'), store('keys', 'HsmSecretStore')],
        { keys: [mapping('am.services.oauth2.oidc.signing.RSA')] }
      )
    );
    expect(records).toHaveLength(1);
  });

  it.each<[string, unknown, Record<string, unknown>]>([
    ['stores that are no list', {}, {}],
    ['a store that is no object', ['x'], {}],
    ['a store without a type', [{ _id: 'a' }], {}],
    ['mappings that are no list', [ESV], { ESV: {} }],
    ['a mapping without a label', [ESV], { ESV: [{ aliases: [] }] }],
    ['a label that is no text', [ESV], { ESV: [mapping(1)] }],
    ['a label of a great length', [ESV], { ESV: [mapping('a'.repeat(2000))] }],
    ['a sparse list of mappings', [ESV], { ESV: new Array(2) }],
  ])('are unreadable with %s', async (_name, stores, mappings) => {
    await expect(
      readSecretMappingsSecuritySource(
        { state: state() },
        readers(stores, mappings)
      )
    ).rejects.toThrow('Error reading security secret mappings');
  });

  it('say the status of a failure and are not offered in the root realm of Cloud that refuses them', async () => {
    const refusal = Object.assign(new Error('refused'), {
      response: { status: 403 },
    });
    const failing = {
      readStores: (async () => {
        throw new FrodoError('Error reading secret stores', refusal);
      }) as never,
      readMappings: (async () => []) as never,
    };
    await expect(
      readSecretMappingsSecuritySource({ state: state() }, failing)
    ).rejects.toThrow('Error reading security secret mappings (HTTP 403)');
    await expect(
      readSecretMappingsSecuritySource({ state: state('cloud', '/') }, failing)
    ).rejects.toThrow(SecuritySourceNotApplicableError);
  });
});

describe('the records of the mappings and the ESV secrets that they name', () => {
  const signing = 'am.services.oauth2.oidc.signing.RSA';
  const to = (secretId: string, aliases: unknown) => ({
    _id: secretId,
    secretId,
    aliases,
  });
  const page = (ids: unknown[], more: Record<string, unknown> = {}) => ({
    result: ids.map((_id) => ({ _id, description: 'marker-description' })),
    pagedResultsCookie: null,
    remainingPagedResults: -1,
    ...more,
  });

  const targetReaders = (
    mappings: unknown,
    secrets: unknown,
    stores: unknown = [ESV]
  ): SecretMappingTargetReaders & { asked: string[] } => {
    const base = readers(stores, { ESV: mappings });
    return Object.assign(base, {
      readSecrets: (async () => {
        base.asked.push('secrets');
        if (secrets instanceof Error) throw secrets;
        return secrets;
      }) as never,
    });
  };

  it('count the aliases, those that name no secret and whether the active one is among them, and hold no alias', async () => {
    const reads = targetReaders(
      [
        to(signing, ['esv-marker-gone']),
        to('am.older.gone', ['esv-marker-here', 'esv-marker-old']),
        to('am.active.gone', ['esv-marker-new', 'esv-marker-here']),
        to('am.all.here', ['esv-marker-here']),
        // the platform looks a secret up by its whole id: without the prefix, or in other letters, it is not there
        to('am.without.prefix', ['marker-here']),
        to('am.other.letters', ['ESV-marker-here']),
        to('am.no.alias', []),
      ],
      page(['esv-marker-here'])
    );
    const records = await readSecretMappingTargetsSecuritySource(
      { state: state() },
      reads
    );
    expect(records.map((record) => Object.values(record).slice(1))).toEqual([
      [signing, 'ESV', 1, 1, true],
      ['am.older.gone', 'ESV', 2, 1, false],
      ['am.active.gone', 'ESV', 2, 1, true],
      ['am.all.here', 'ESV', 1, 0, false],
      ['am.without.prefix', 'ESV', 1, 1, true],
      ['am.other.letters', 'ESV', 1, 1, true],
      ['am.no.alias', 'ESV', 0, 0, false],
    ]);
    expect(records[0]).toEqual({
      _id: `ESV/${signing}`,
      label: signing,
      store: 'ESV',
      aliasCount: 1,
      missingCount: 1,
      activeMissing: true,
    });
    expect(JSON.stringify(records)).not.toContain('marker');
    expect(reads.asked).toEqual(['ESV', 'secrets']);
  });

  it('are made of the ESV store only: the aliases of another store name no ESV secret', async () => {
    const reads = targetReaders([], page([]), [
      store('default-keystore', 'KeyStoreSecretStore'),
      ESV,
    ]);
    await readSecretMappingTargetsSecuritySource({ state: state() }, reads);
    expect(reads.asked).toEqual(['ESV', 'secrets']);
  });

  it.each<[string, unknown, unknown, string]>([
    [
      'a mapping without aliases',
      [{ secretId: signing }],
      page([]),
      'secret mapping 1 has no usable aliases',
    ],
    [
      'aliases that are no list',
      [to(signing, 'esv-marker')],
      page([]),
      'secret mapping 1 has no usable aliases',
    ],
    [
      'an alias that is no text',
      [to(signing, [1])],
      page([]),
      'alias 1 of the secret mapping 1',
    ],
    [
      'a sparse list of aliases',
      [to(signing, new Array(1))],
      page([]),
      'alias 1 of the secret mapping 1',
    ],
    [
      'more aliases than are read',
      [to(signing, new Array(1001).fill('esv-a'))],
      page([]),
      'secret mapping 1 has no usable aliases',
    ],
    ['mappings that are no list', {}, page([]), 'secret mappings'],
  ])(
    'are unreadable with %s, and the ESV secrets are not read',
    async (_name, mappings, secrets, reason) => {
      const reads = targetReaders(mappings, secrets);
      await expect(
        readSecretMappingTargetsSecuritySource({ state: state() }, reads)
      ).rejects.toThrow(
        new RegExp(`^Error reading security secret mappings: .*${reason}`)
      );
      expect(reads.asked).toEqual(['ESV']);
    }
  );

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['a list without a result', { pagedResultsCookie: null }],
    ['a result that is no list', { result: {} }],
    ['a secret that is no object', { result: ['esv-marker'] }],
    ['a secret without an id', page([undefined])],
    ['a page with a cookie', page(['esv-a'], { pagedResultsCookie: 'next' })],
    ['a page with more to come', page(['esv-a'], { remainingPagedResults: 2 })],
    ['more secrets than are read', page(new Array(10001).fill('esv-a'))],
    ['an answer that cannot be copied', { result: [() => 'esv-a'] }],
  ])(
    'are unreadable when the ESV secrets are %s, which is never a passing answer',
    async (_name, secrets) => {
      const failure = await readSecretMappingTargetsSecuritySource(
        { state: state() },
        targetReaders([to(signing, ['esv-marker'])], secrets)
      ).then(
        () => 'passed',
        (error: Error) => error.message
      );
      expect(failure).toMatch(/^Error reading security ESV secrets: /);
      expect(failure).not.toContain('marker');
    }
  );

  it('say the status of a failed read of either list, in the root realm too for the secrets', async () => {
    const refusal = (status: number) =>
      new FrodoError(
        'Error reading secrets',
        Object.assign(new Error('MARKER'), { response: { status } })
      );
    for (const realm of ['alpha', '/'])
      await expect(
        readSecretMappingTargetsSecuritySource(
          { state: state('cloud', realm) },
          targetReaders([], refusal(403))
        )
      ).rejects.toThrow('Error reading security ESV secrets (HTTP 403)');
    await expect(
      readSecretMappingTargetsSecuritySource(
        { state: state() },
        targetReaders(refusal(500), page([]))
      )
    ).rejects.toThrow('Error reading security secret mappings (HTTP 500)');
  });

  it('are not offered in the root realm of Cloud that refuses the mappings', async () => {
    const reads = targetReaders(
      Object.assign(new Error('refused'), { response: { status: 403 } }),
      page([])
    );
    await expect(
      readSecretMappingTargetsSecuritySource(
        { state: state('cloud', '/') },
        reads
      )
    ).rejects.toThrow(SecuritySourceNotApplicableError);
    expect(reads.asked).toEqual(['ESV']);
  });
});
