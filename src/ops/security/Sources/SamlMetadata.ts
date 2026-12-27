/*
 * A small reader of the metadata of one SAML 2.0 entity, as the platform
 * exports it. The library bundles no XML parser, and the security source needs
 * a few things of a document only: the entity id, and of each role its
 * certificates and the algorithms that it names. The reader is one pass over
 * the text, it reads a document of a bounded size, depth and number of
 * elements, it refuses a document type declaration and every entity that XML
 * does not define, and what it cannot read it refuses with a fixed text that
 * holds nothing of the document.
 */

/** The longest document that the reader takes, in characters. */
export const SAML_METADATA_MAX_LENGTH = 2 * 1024 * 1024;
/** The deepest nesting of elements that the reader takes. */
export const SAML_METADATA_MAX_DEPTH = 32;
/** The most elements of a document. */
export const SAML_METADATA_MAX_ELEMENTS = 20000;
/** The longest name of an element or an attribute. */
const MAX_NAME = 256;
/** The longest value of an attribute, as it is written. */
const MAX_VALUE = 8192;
/** The most attributes of one element. */
const MAX_ATTRIBUTES = 64;
/** The most certificates of a document. */
const MAX_CERTIFICATES = 100;
/** The longest text of a certificate. */
const MAX_CERTIFICATE_TEXT = 65536;

/** What the reader takes of one role of an entity. */
export interface SamlRoleMetadata {
  /** The local name of the element of the role, such as `IDPSSODescriptor`. */
  element: string;
  /** The `xsi:type` of a `RoleDescriptor`. */
  type?: string;
  /** The certificates of the keys that sign, as base64 text without white space. */
  signingCertificates: string[];
  /** The certificates of the keys that others encrypt for. */
  encryptionCertificates: string[];
  signingAlgorithms: string[];
  digestAlgorithms: string[];
  encryptionAlgorithms: string[];
}

/** What the reader takes of one entity. */
export interface SamlMetadata {
  entityId: string;
  /** The signing algorithms that the entity names for all its roles. */
  signingAlgorithms: string[];
  /** The digest algorithms that the entity names for all its roles. */
  digestAlgorithms: string[];
  roles: SamlRoleMetadata[];
}

/** A reason that a document cannot be read, which is a sentence that names no value. */
export class SamlMetadataError extends Error {
  constructor(reason: string) {
    super(`The SAML metadata ${reason}`);
    this.name = 'SamlMetadataError';
  }
}

const refuse = (reason: string): never => {
  throw new SamlMetadataError(reason);
};

const SPACE: ReadonlySet<string> = new Set([' ', '\t', '\r', '\n']);
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);
/** A reference that XML defines; a `&` that does not start one is refused. */
const REFERENCE =
  /&(?:(amp|lt|gt|quot|apos)|#x([0-9a-fA-F]{1,6})|#([0-9]{1,7}));|&/g;

/** A text with its references replaced, each by the character it stands for. */
function decoded(text: string): string {
  return text.replace(
    REFERENCE,
    (_match: string, name?: string, hex?: string, decimal?: string) => {
      if (name !== undefined) return NAMED_ENTITIES.get(name);
      const code =
        hex !== undefined
          ? Number.parseInt(hex, 16)
          : decimal !== undefined
            ? Number(decimal)
            : NaN;
      if (!(code >= 0 && code <= 0x10ffff))
        refuse('holds a reference that XML does not define');
      return String.fromCodePoint(code);
    }
  );
}

const localName = (name: string): string =>
  name.slice(name.lastIndexOf(':') + 1);

interface Element {
  name: string;
  local: string;
  attributes: Map<string, string>;
}

/** A start tag from `from`, the position after its `<`: the element, where the text goes on and whether the element is closed. */
function startTag(
  text: string,
  from: number
): { element: Element; next: number; closed: boolean } {
  let at = from;
  const skip = () => {
    while (at < text.length && SPACE.has(text[at])) at++;
  };
  const name = (): string => {
    const start = at;
    while (
      at < text.length &&
      !SPACE.has(text[at]) &&
      !'<>/="\''.includes(text[at])
    ) {
      at++;
      if (at - start > MAX_NAME) refuse('has a name that is too long');
    }
    return text.slice(start, at);
  };
  const elementName = name();
  if (elementName === '') refuse('has a tag without a name');
  const attributes = new Map<string, string>();
  for (;;) {
    const before = at;
    skip();
    if (at >= text.length) refuse('ends inside a tag');
    if (text[at] === '>') {
      at++;
      return { element: element(), next: at, closed: false };
    }
    if (text.startsWith('/>', at))
      return { element: element(), next: at + 2, closed: true };
    if (before === at) refuse('has a tag that cannot be read');
    const attribute = name();
    if (attribute === '') refuse('has a tag that cannot be read');
    skip();
    if (text[at] !== '=') refuse('has an attribute without a value');
    at++;
    skip();
    const quote = text[at];
    if (quote !== '"' && quote !== "'")
      refuse('has an attribute value without quotes');
    const end = text.indexOf(quote, at + 1);
    if (end === -1) refuse('ends inside an attribute value');
    if (end - at - 1 > MAX_VALUE)
      refuse('has an attribute value that is too long');
    const value = text.slice(at + 1, end);
    if (value.includes('<')) refuse('has a "<" in an attribute value');
    if (attributes.has(attribute)) refuse('repeats an attribute');
    if (attributes.size >= MAX_ATTRIBUTES)
      refuse('has an element with too many attributes');
    attributes.set(attribute, decoded(value));
    at = end + 1;
  }
  function element(): Element {
    return { name: elementName, local: localName(elementName), attributes };
  }
}

/**
 * Read the metadata of one SAML 2.0 entity. The root element is an
 * `EntityDescriptor` with an entity id; each child of it whose name ends with
 * `Descriptor` is a role, and a `KeyDescriptor` of a role holds its
 * certificates (of the use that it names, of both uses when it names none).
 * The methods of the algorithm support extension are those of the role they
 * stand in, or of the entity. What belongs to the XML signature of the document
 * itself is not read, and neither is the digest inside an encryption method,
 * which is a part of the encryption.
 *
 * @internal
 * @param document - The document, which must be text.
 * @returns What the document says of the entity.
 * @throws SamlMetadataError if the document cannot be read as the metadata of an entity.
 */
export function readSamlMetadata(document: unknown): SamlMetadata {
  if (typeof document !== 'string' || document === '')
    refuse('is not a document');
  const text = document as string;
  if (text.length > SAML_METADATA_MAX_LENGTH)
    refuse(`is longer than ${SAML_METADATA_MAX_LENGTH} characters`);

  const open: Element[] = [];
  let elements = 0;
  let rootClosed = false;
  let metadata: SamlMetadata | undefined;
  /** The role that the reader is inside, when it is inside one. */
  let role: SamlRoleMetadata | undefined;
  /** The text of the certificate that the reader is inside, in pieces. */
  let certificate: string[] | undefined;
  let certificateLength = 0;
  let certificates = 0;

  const inside = (local: string): boolean =>
    open.some((entry) => entry.local === local);
  /** What each list holds, so that a list of many different values is made in one pass. */
  const held = new Map<string[], Set<string>>();
  const add = (list: string[], value: string) => {
    let values = held.get(list);
    if (values === undefined) held.set(list, (values = new Set()));
    if (values.has(value)) return;
    values.add(value);
    list.push(value);
  };
  const algorithmOf = (element: Element): string => {
    const algorithm = element.attributes.get('Algorithm');
    if (!algorithm) refuse('has a method without an algorithm');
    return algorithm;
  };
  const characters = (piece: string) => {
    if (open.length === 0) {
      if (piece.trim() !== '') refuse('has text outside of its root element');
      return;
    }
    if (certificate === undefined) return;
    certificateLength += piece.length;
    if (certificateLength > MAX_CERTIFICATE_TEXT)
      refuse('has a certificate that is too long');
    certificate.push(piece);
  };

  const started = (element: Element) => {
    if (certificate !== undefined)
      refuse('has a certificate that holds an element');
    if (++elements > SAML_METADATA_MAX_ELEMENTS)
      refuse(`has more than ${SAML_METADATA_MAX_ELEMENTS} elements`);
    if (open.length >= SAML_METADATA_MAX_DEPTH)
      refuse(`is nested deeper than ${SAML_METADATA_MAX_DEPTH} elements`);
    if (open.length === 0) {
      if (rootClosed) refuse('has more than one root element');
      if (element.local !== 'EntityDescriptor')
        refuse('is not the description of one entity');
      const entityId = element.attributes.get('entityID');
      if (!entityId) refuse('names no entity');
      metadata = {
        entityId,
        signingAlgorithms: [],
        digestAlgorithms: [],
        roles: [],
      };
      return;
    }
    // the signature of the document is not a part of what the entity does
    if (element.local === 'Signature' || inside('Signature')) return;
    if (
      open.length === 1 &&
      element.local.endsWith('Descriptor') &&
      element.local !== 'KeyDescriptor'
    ) {
      const type = element.attributes.get('xsi:type');
      role = {
        element: element.local,
        ...(type === undefined ? {} : { type }),
        signingCertificates: [],
        encryptionCertificates: [],
        signingAlgorithms: [],
        digestAlgorithms: [],
        encryptionAlgorithms: [],
      };
      metadata.roles.push(role);
      return;
    }
    if (element.local === 'KeyDescriptor') {
      const use = element.attributes.get('use');
      if (use !== undefined && use !== 'signing' && use !== 'encryption')
        refuse('has a key of a use that is neither signing nor encryption');
      return;
    }
    if (element.local === 'X509Certificate') {
      if (role && inside('KeyDescriptor')) {
        if (++certificates > MAX_CERTIFICATES)
          refuse(`has more than ${MAX_CERTIFICATES} certificates`);
        certificate = [];
        certificateLength = 0;
      }
      return;
    }
    if (element.local === 'EncryptionMethod') {
      if (role && inside('KeyDescriptor'))
        add(role.encryptionAlgorithms, algorithmOf(element));
      return;
    }
    if (inside('EncryptionMethod')) return;
    const holder = role ?? metadata;
    if (element.local === 'SigningMethod')
      add(holder.signingAlgorithms, algorithmOf(element));
    if (element.local === 'DigestMethod')
      add(holder.digestAlgorithms, algorithmOf(element));
  };

  const ended = () => {
    const element = open.pop();
    if (element.local === 'X509Certificate' && certificate !== undefined) {
      const value = certificate.join('').replace(/[ \t\r\n]+/g, '');
      const use = open
        .findLast((entry) => entry.local === 'KeyDescriptor')
        .attributes.get('use');
      if (use !== 'encryption') add(role.signingCertificates, value);
      if (use !== 'signing') add(role.encryptionCertificates, value);
      certificate = undefined;
    }
    if (open.length === 1) role = undefined;
    if (open.length === 0) rootClosed = true;
  };

  let at = 0;
  /** The position after `end`, which closes what began at `at`; the document is refused when it is not there. */
  const after = (end: string, from: number, what: string): number => {
    const found = text.indexOf(end, from);
    if (found === -1) refuse(`ends inside ${what}`);
    return found + end.length;
  };
  while (at < text.length) {
    const next = text.indexOf('<', at);
    const piece = text.slice(at, next === -1 ? text.length : next);
    if (piece !== '') characters(decoded(piece));
    if (next === -1) break;
    at = next;
    if (text.startsWith('<!--', at)) {
      at = after('-->', at + 4, 'a comment');
    } else if (text.startsWith('<![CDATA[', at)) {
      const end = after(']]>', at + 9, 'a block of text');
      characters(text.slice(at + 9, end - 3));
      at = end;
    } else if (text.startsWith('<?', at)) {
      at = after('?>', at + 2, 'an instruction');
    } else if (text.startsWith('<!', at)) {
      refuse('has a declaration, which is not read');
    } else if (text.startsWith('</', at)) {
      const end = after('>', at + 2, 'an end tag');
      if (end - at > MAX_NAME + 16) refuse('has an end tag that is too long');
      const name = text.slice(at + 2, end - 1).trimEnd();
      if (name !== open.at(-1)?.name)
        refuse('has an end tag that does not match its element');
      ended();
      at = end;
    } else {
      const { element, next: end, closed } = startTag(text, at + 1);
      started(element);
      open.push(element);
      if (closed) ended();
      at = end;
    }
  }
  if (open.length > 0 || !metadata) refuse('ends before its root element does');
  return metadata;
}
