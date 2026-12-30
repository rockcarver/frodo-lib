/**
 * What the library reads of the metadata of a remote SAML2 provider before it creates one from it: the entity ids that it
 * names. The server creates the provider of the metadata, whatever the configuration that is imported says, while the check
 * for an existing provider and a selection by id look at the entity id of the configuration.
 *
 * Pure: no request, no file, no state. The text is scanned, not parsed into a document: comments, CDATA sections and
 * processing instructions are passed over, and every `EntityDescriptor` element, with or without a namespace prefix and at
 * any depth, is looked at.
 */
import { FrodoError } from '../FrodoError';

/** What the scan stops at: a part that holds no element, or the start tag of an `EntityDescriptor` with its attributes. */
const PART =
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<(?:[^\s/<>!?:]+:)?EntityDescriptor(?=[\s/>])((?:\s*[^\s=/<>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)/g;

/** One attribute of a start tag. */
const ATTRIBUTE = /([^\s=/<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** A reference of XML: one of the five named ones, or a character by its number. */
const REFERENCE = /&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/g;

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * The value of an attribute as an XML parser reads it: a line break or a tab that stands in it is a blank, and the
 * references are the characters that they stand for. A reference that is not one of XML stays as it is written.
 */
function attributeValue(written: string): string {
  return written
    .replace(/\r\n/g, '\n')
    .replace(/[\t\n\r]/g, ' ')
    .replace(REFERENCE, (reference: string, name: string) => {
      if (!name.startsWith('#')) return NAMED[name];
      const code = Number(
        name.startsWith('#x') ? `0x${name.slice(2)}` : name.slice(1)
      );
      return code <= 0x10ffff ? String.fromCodePoint(code) : reference;
    });
}

/**
 * The entity ids that a metadata names: the `entityID` of each of its `EntityDescriptor` elements, in the order of the text.
 * @param {string} xml the metadata
 * @returns {string[]} the entity ids; none when the text names none
 */
export function entityIdsOfMetadata(xml: string): string[] {
  const ids: string[] = [];
  for (const [, attributes] of xml.matchAll(PART)) {
    if (attributes === undefined) continue;
    for (const [, name, double, single] of attributes.matchAll(ATTRIBUTE)) {
      if (name === 'entityID') ids.push(attributeValue(double ?? single));
    }
  }
  return ids;
}

/**
 * Refuse a metadata that names another entity than the provider that is imported: the server would create that other entity.
 * A metadata that names no entity id is left to the server, which refuses it.
 * @param {string} metaData the metadata, base64url encoded, as it is sent
 * @param {string} entityId the entity id of the configuration of the provider
 * @throws {FrodoError} if the metadata names another entity id
 */
export function assertMetadataNamesEntity(
  metaData: string,
  entityId: string
): void {
  const other = entityIdsOfMetadata(
    Buffer.from(metaData, 'base64url').toString('utf-8')
  ).find((id) => id !== entityId);
  if (other !== undefined) {
    throw new FrodoError(
      `The metadata of the provider ${JSON.stringify(entityId)} names another entity id, ${JSON.stringify(other)}: the server would create that provider, so nothing is written.`
    );
  }
}
