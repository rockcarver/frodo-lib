/**
 * Run tests
 *
 *        npm run test:only -- src/ops/security/Sources/SamlMetadata
 *
 * The small reader of the metadata of a SAML 2.0 entity: what it takes from a
 * document that the platform exports, and what it refuses. Hermetic.
 */
import { jest } from '@jest/globals';
import {
  readSamlMetadata,
  SAML_METADATA_MAX_DEPTH,
  SAML_METADATA_MAX_ELEMENTS,
  SAML_METADATA_MAX_LENGTH,
} from './SamlMetadata';

const NS =
  'xmlns="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:alg="urn:oasis:names:tc:SAML:metadata:algsupport"';
const RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
const SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';
const SHA256 = 'http://www.w3.org/2001/04/xmlenc#sha256';
const OAEP = 'http://www.w3.org/2001/04/xmlenc#rsa-oaep-mgf1p';
const AES = 'http://www.w3.org/2001/04/xmlenc#aes128-cbc';

const key = (use: string | undefined, certificate: string, more = '') =>
  `<KeyDescriptor${use === undefined ? '' : ` use="${use}"`}><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certificate}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>${more}</KeyDescriptor>`;

const entity = (body: string, attributes = 'entityID="https://sp.test"') =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<EntityDescriptor ${attributes} ${NS}>${body}</EntityDescriptor>\n`;

const role = (name: string, body: string) => `<${name}>${body}</${name}>`;

describe('what the reader takes from a document', () => {
  it('takes the certificates by their use and the algorithms of a role', () => {
    const document = entity(
      role(
        'SPSSODescriptor',
        key('signing', 'AAAA') +
          key(
            'encryption',
            'BBBB',
            `<EncryptionMethod Algorithm="${OAEP}"><ds:DigestMethod Algorithm="${SHA1}"/></EncryptionMethod><EncryptionMethod Algorithm="${AES}"><xenc:KeySize xmlns:xenc="http://www.w3.org/2001/04/xmlenc#">128</xenc:KeySize></EncryptionMethod>`
          )
      )
    );
    expect(readSamlMetadata(document)).toEqual({
      entityId: 'https://sp.test',
      signingAlgorithms: [],
      digestAlgorithms: [],
      roles: [
        {
          element: 'SPSSODescriptor',
          signingCertificates: ['AAAA'],
          encryptionCertificates: ['BBBB'],
          signingAlgorithms: [],
          // the digest of a key transport is a part of the encryption, not a digest of a signature
          digestAlgorithms: [],
          encryptionAlgorithms: [OAEP, AES],
        },
      ],
    });
  });

  it('gives a key without a use to signing and to encryption', () => {
    const [sp] = readSamlMetadata(
      entity(role('SPSSODescriptor', key(undefined, 'AAAA')))
    ).roles;
    expect(sp.signingCertificates).toEqual(['AAAA']);
    expect(sp.encryptionCertificates).toEqual(['AAAA']);
  });

  it('takes the algorithms of the extensions of the entity and of a role, apart', () => {
    const read = readSamlMetadata(
      entity(
        `<Extensions><alg:DigestMethod Algorithm="${SHA1}"/><alg:SigningMethod Algorithm="${RSA_SHA1}"/></Extensions>` +
          role(
            'IDPSSODescriptor',
            `<Extensions><alg:DigestMethod Algorithm="${SHA256}"></alg:DigestMethod></Extensions>`
          )
      )
    );
    expect(read.signingAlgorithms).toEqual([RSA_SHA1]);
    expect(read.digestAlgorithms).toEqual([SHA1]);
    expect(read.roles[0].digestAlgorithms).toEqual([SHA256]);
    expect(read.roles[0].signingAlgorithms).toEqual([]);
  });

  it('leaves out what belongs to the signature of the document itself', () => {
    const read = readSamlMetadata(
      entity(
        `<ds:Signature><ds:SignedInfo><ds:Reference URI="#a"><ds:DigestMethod Algorithm="${SHA1}"/></ds:Reference></ds:SignedInfo><ds:KeyInfo><ds:X509Data><ds:X509Certificate>CCCC</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>` +
          role('IDPSSODescriptor', '')
      )
    );
    expect(read.digestAlgorithms).toEqual([]);
    expect(read.roles).toEqual([
      expect.objectContaining({
        signingCertificates: [],
        encryptionCertificates: [],
      }),
    ]);
  });

  it('reads prefixed names, the type of a role descriptor, white space in a certificate and escaped text', () => {
    const read = readSamlMetadata(
      `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="urn:a&amp;b &#65;&#x42;">
         <md:RoleDescriptor xsi:type="query:AttributeQueryDescriptorType" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
           <md:KeyDescriptor use='signing'><ds:KeyInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:X509Data><ds:X509Certificate>AA&#13;
             AA<![CDATA[BBBB]]></ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor>
         </md:RoleDescriptor>
       </md:EntityDescriptor>`
    );
    expect(read.entityId).toBe('urn:a&b AB');
    expect(read.roles).toEqual([
      expect.objectContaining({
        element: 'RoleDescriptor',
        type: 'query:AttributeQueryDescriptorType',
        signingCertificates: ['AAAABBBB'],
      }),
    ]);
  });

  it('is not misled by comments, processing instructions, text blocks or a ">" in an attribute', () => {
    const read = readSamlMetadata(
      entity(
        `<!-- <SPSSODescriptor>${key('signing', 'AAAA')}</SPSSODescriptor> -->` +
          `<?target <SigningMethod Algorithm="${RSA_SHA1}"/> ?>` +
          `<Organization><OrganizationName><![CDATA[</EntityDescriptor><SigningMethod Algorithm="${RSA_SHA1}"/>]]></OrganizationName></Organization>` +
          role(
            'SPSSODescriptor',
            '<NameIDFormat note="a > b />">urn:x</NameIDFormat>'
          )
      )
    );
    expect(read.signingAlgorithms).toEqual([]);
    expect(read.roles).toEqual([
      expect.objectContaining({ signingCertificates: [] }),
    ]);
  });
});

describe('what the reader refuses', () => {
  const good = entity(role('SPSSODescriptor', key('signing', 'AAAA')));

  it.each<[string, unknown]>([
    ['no document', undefined],
    ['an object', { toString: () => good }],
    ['a list', [good]],
    ['an empty text', ''],
    ['a text that is no document', 'Not Found'],
    ['an HTML page', '<!DOCTYPE html><html><body>Sign in</body></html>'],
    ['another root', '<EntitiesDescriptor entityID="a"></EntitiesDescriptor>'],
    ['no entity id', entity('', 'ID="x"')],
    ['an empty entity id', entity('', 'entityID=""')],
    [
      'a document type with entities',
      `<!DOCTYPE d [<!ENTITY a "aaaa">]>${entity('')}`,
    ],
    ['an entity that XML does not define', entity('', 'entityID="&nbsp;"')],
    ['a lone ampersand', entity('', 'entityID="a & b"')],
    ['a reference past Unicode', entity('', 'entityID="&#x110000;"')],
    ['an end tag that does not match', entity('<SPSSODescriptor></Other>')],
    ['an end tag with another prefix', entity('<a:b></c:b>')],
    ['a root that is not closed', good.replace('</EntityDescriptor>', '')],
    ['a second root', `${good}<EntityDescriptor entityID="b"/>`],
    ['text after the root', `${good}extra`],
    ['text before the root', `extra${entity('')}`],
    ['an unterminated comment', entity('<!-- ')],
    ['an unterminated text block', entity('<![CDATA[ ')],
    ['an unterminated instruction', entity('<?x ')],
    ['an unterminated tag', entity('<a ')],
    ['an unterminated value', entity('<a b="c')],
    ['a value without quotes', entity('<a b=c/>')],
    ['an attribute without a value', entity('<a b/>')],
    ['a "<" in a value', entity('<a b="<"/>')],
    ['a repeated attribute', entity('<a b="1" b="2"/>')],
    ['a tag without a name', entity('< />')],
    [
      'a certificate that holds an element',
      entity(role('SPSSODescriptor', key('signing', '<b/>'))),
    ],
    [
      'a use that is neither',
      entity(role('SPSSODescriptor', key('other', 'A'))),
    ],
    [
      'a method without an algorithm',
      entity(
        role('SPSSODescriptor', key('signing', 'A', '<EncryptionMethod/>'))
      ),
    ],
  ])('%s', (_name, document) => {
    expect(() => readSamlMetadata(document)).toThrow(/SAML metadata/);
  });

  it('a document that is longer, deeper or larger than the reader takes', () => {
    expect(() =>
      readSamlMetadata(entity(`<a>${'x'.repeat(SAML_METADATA_MAX_LENGTH)}</a>`))
    ).toThrow('longer than');
    const deep = SAML_METADATA_MAX_DEPTH + 1;
    expect(() =>
      readSamlMetadata(entity('<a>'.repeat(deep) + '</a>'.repeat(deep)))
    ).toThrow('nested');
    expect(() =>
      readSamlMetadata(entity('<a/>'.repeat(SAML_METADATA_MAX_ELEMENTS)))
    ).toThrow('elements');
  });

  it('a document type declaration before its root, also one that declares nothing', () => {
    for (const declaration of [
      '<!DOCTYPE EntityDescriptor>',
      '<!DOCTYPE EntityDescriptor SYSTEM "http://example.invalid/e.dtd">',
    ])
      expect(() => readSamlMetadata(`${declaration}${entity('')}`)).toThrow(
        'has a declaration, which is not read'
      );
  });

  it('says why in a fixed text that holds nothing of the document', () => {
    let said = '';
    try {
      readSamlMetadata(entity('<a></MARKER-SECRET>'));
    } catch (error) {
      said = (error as Error).message;
    }
    expect(said).toContain('SAML metadata');
    expect(said).not.toContain('MARKER');
  });

  it('reads a large hostile document quickly', () => {
    const size = SAML_METADATA_MAX_LENGTH - 200;
    for (const filler of ['<', '<!--', '<a b="', '&', '<![CDATA[']) {
      const document = entity(filler.repeat(Math.floor(size / filler.length)));
      const started = Date.now();
      expect(() => readSamlMetadata(document)).toThrow('SAML metadata');
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });

  it('keeps each different value of many once, in one pass over the list that holds them', () => {
    const different = SAML_METADATA_MAX_ELEMENTS - 10;
    const document = entity(
      Array.from(
        { length: different },
        (_, index) => `<SigningMethod Algorithm="urn:test:algorithm:${index}"/>`
      ).join('') + '<SigningMethod Algorithm="urn:test:algorithm:0"/>'
    );
    // a search of the list for each value would take time that grows with the square of their number
    const searched = jest.spyOn(Array.prototype, 'includes');
    let read: ReturnType<typeof readSamlMetadata>;
    let longest = 0;
    try {
      read = readSamlMetadata(document);
      for (const list of searched.mock.contexts as unknown[])
        if (Array.isArray(list)) longest = Math.max(longest, list.length);
    } finally {
      searched.mockRestore();
    }
    expect(read.signingAlgorithms).toHaveLength(different);
    expect(longest).toBeLessThan(100);
  });
});
