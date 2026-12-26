/**
 * What the tests of the SAML security source share: certificates that are made
 * while a test runs (no key is ever a file of the repository), and the metadata
 * and the provider of an entity, shaped like those of the platform.
 */
import { generateKeyPairSync, webcrypto } from 'node:crypto';
import 'reflect-metadata';
import { PublicKey, X509CertificateGenerator } from '@peculiar/x509';

export type CertificateType = 'rsa' | 'ec' | 'ed25519' | 'dsa';

let signer: Promise<CryptoKeyPair> | undefined;
const made = new Map<CertificateType, Promise<string>>();

function subjectKey(type: CertificateType): Buffer {
  const encoding = {
    publicKeyEncoding: { type: 'spki' as const, format: 'der' as const },
    privateKeyEncoding: { type: 'pkcs8' as const, format: 'der' as const },
  };
  if (type === 'rsa')
    return generateKeyPairSync('rsa', { modulusLength: 2048, ...encoding })
      .publicKey;
  if (type === 'ec')
    return generateKeyPairSync('ec', { namedCurve: 'P-256', ...encoding })
      .publicKey;
  if (type === 'dsa')
    return generateKeyPairSync('dsa', {
      modulusLength: 2048,
      divisorLength: 224,
      ...encoding,
    }).publicKey;
  return generateKeyPairSync('ed25519', encoding).publicKey;
}

/** A certificate whose public key is of the type, as base64 of its DER, as metadata holds it. */
export function testCertificate(type: CertificateType): Promise<string> {
  let certificate = made.get(type);
  if (!certificate) {
    signer ??= webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify']
    ) as unknown as Promise<CryptoKeyPair>;
    certificate = signer.then(async (keys) => {
      const created = await X509CertificateGenerator.create({
        serialNumber: '01',
        subject: 'CN=saml.test',
        issuer: 'CN=saml.test',
        notBefore: new Date('2026-01-01T00:00:00Z'),
        notAfter: new Date('2027-01-01T00:00:00Z'),
        publicKey: new PublicKey(new Uint8Array(subjectKey(type))),
        signingKey: keys.privateKey,
        signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
      });
      return Buffer.from(created.rawData).toString('base64');
    });
    made.set(type, certificate);
  }
  return certificate;
}

export interface TestRole {
  descriptor:
    'IDPSSODescriptor' | 'SPSSODescriptor' | 'AttributeAuthorityDescriptor';
  signing?: string;
  encryption?: string;
  encryptionMethods?: string[];
  signingMethods?: string[];
  digestMethods?: string[];
}

const keyDescriptor = (
  use: string,
  certificate: string,
  methods: string[] = []
): string =>
  `<KeyDescriptor use="${use}"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certificate}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>${methods
    .map(
      (algorithm) =>
        `<EncryptionMethod Algorithm="${algorithm}"><ds:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/></EncryptionMethod>`
    )
    .join('')}</KeyDescriptor>`;

/** The metadata of an entity as the platform exports it. */
export function testMetadata(entityId: string, roles: TestRole[]): string {
  const body = roles
    .map((role) => {
      const extensions = [
        ...(role.digestMethods ?? []).map(
          (algorithm) => `<alg:DigestMethod Algorithm="${algorithm}"/>`
        ),
        ...(role.signingMethods ?? []).map(
          (algorithm) => `<alg:SigningMethod Algorithm="${algorithm}"/>`
        ),
      ].join('');
      return `<${role.descriptor} protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">${
        extensions ? `<Extensions>${extensions}</Extensions>` : ''
      }${role.signing ? keyDescriptor('signing', role.signing) : ''}${
        role.encryption
          ? keyDescriptor('encryption', role.encryption, role.encryptionMethods)
          : ''
      }<NameIDFormat>urn:oasis:names:tc:SAML:2.0:nameid-format:transient</NameIDFormat></${role.descriptor}>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<EntityDescriptor entityID="${entityId}" xmlns="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" xmlns:alg="urn:oasis:names:tc:SAML:metadata:algsupport">${body}</EntityDescriptor>\n`;
}

/** The stub of an entity as the list of providers answers it. */
export function testStub(
  entityId: string,
  roles: string[],
  location: 'hosted' | 'remote' = 'hosted'
) {
  return {
    _id: Buffer.from(entityId).toString('base64url'),
    entityId,
    location,
    roles,
  };
}

/** The configuration of a hosted entity, with the algorithms that are set on a role. */
export function testProvider(
  entityId: string,
  roles: Record<string, Record<string, unknown> | undefined>
) {
  return {
    _id: Buffer.from(entityId).toString('base64url'),
    entityId,
    ...Object.fromEntries(
      Object.entries(roles).map(([role, algorithms]) => [
        role,
        {
          assertionContent: {
            signingAndEncryption: {
              requestResponseSigning: {},
              encryption: {},
              secretIdAndAlgorithms: algorithms ?? {},
            },
          },
        },
      ])
    ),
  };
}
