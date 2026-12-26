import { getJwkSet } from '../../../api/OAuth2OIDCApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { securityOwnMember } from '../Safety';
import { securityIsNotFound, securityReadFailure } from './Cause';
import { securityNotApplicable } from './NotApplicable';

/** The most keys of an answer: a list that is cut would read as a list without the key that matters. */
const MAX_KEYS = 1000;
/** The longest type, use or curve of a key. */
const MAX_NAME = 64;
/** The longest modulus, as base64url text: 4096 characters is a key of 24576 bits. */
const MAX_MODULUS = 4096;
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

const READ_ERROR = 'Error reading security published keys';

/**
 * What the source derives of the published keys: one record for each use, type
 * and size, and nothing of one key (no key id, no count), so that the rotation
 * of a key makes no new finding and changes none.
 */
export interface SecurityPublishedKey {
  /** `<use> <kty> <size>`, such as `sig RSA 2048` or `sig EC P-256`. */
  _id: string;
  /** `sig` or `enc`; `unspecified` for a key whose use is not one of these, which counts for both. */
  use: 'sig' | 'enc' | 'unspecified';
  kty: string;
  /** The size of the modulus of an RSA key. */
  bits?: number;
  /** The curve of an EC or OKP key. */
  crv?: string;
}

/** A reason that the answer cannot be used, which is a sentence that names no value. */
class KeyProblem extends Error {}

const refuse = (reason: string): never => {
  throw new KeyProblem(reason);
};

/** A text of a key, `undefined` when the key has none. */
function nameOf(
  key: object,
  member: string,
  position: number
): string | undefined {
  const value = securityOwnMember(key, member);
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value === '' || value.length > MAX_NAME)
    refuse(`key ${position} has no usable ${member}`);
  return value as string;
}

/** The number of bits of a modulus that is written in base64url. */
function bitsOf(modulus: unknown, position: number): number {
  if (
    typeof modulus !== 'string' ||
    modulus.length > MAX_MODULUS ||
    !BASE64URL.test(modulus)
  )
    refuse(`key ${position} has no usable modulus`);
  const bytes = Buffer.from(modulus as string, 'base64url');
  const first = bytes.findIndex((byte) => byte !== 0);
  if (first === -1) refuse(`key ${position} has a modulus of zero`);
  return (bytes.length - first - 1) * 8 + 32 - Math.clz32(bytes[first]);
}

function deriveKey(entry: unknown, position: number): SecurityPublishedKey {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
    refuse(`key ${position} is not an object`);
  const key = entry as object;
  const kty = nameOf(key, 'kty', position);
  if (kty === undefined) refuse(`key ${position} has no usable kty`);
  const named = nameOf(key, 'use', position);
  const use = named === 'sig' || named === 'enc' ? named : 'unspecified';
  const record: Omit<SecurityPublishedKey, '_id'> = { use, kty };
  if (kty === 'RSA')
    record.bits = bitsOf(securityOwnMember(key, 'n'), position);
  if (kty === 'EC' || kty === 'OKP') {
    record.crv = nameOf(key, 'crv', position);
    if (record.crv === undefined) refuse(`key ${position} has no usable curve`);
  }
  const size = record.bits ?? record.crv;
  return {
    _id: [use, kty, ...(size === undefined ? [] : [size])].join(' '),
    ...record,
  };
}

/**
 * The records of a set of published keys. The answer is data from a tenant, so
 * it is copied once and read through its own members only; an answer that is
 * not a set of keys, or that holds a key that cannot be read, is refused with a
 * fixed text, and no key is ever skipped.
 *
 * @internal
 * @param answer - The answer of a read of the published keys.
 * @returns One record for each use, type and size, in the order of the answer.
 * @throws FrodoError if the answer cannot be read as a set of keys.
 */
export function derivePublishedKeys(answer: unknown): SecurityPublishedKey[] {
  try {
    const copy: unknown = structuredClone(answer);
    const keys = securityOwnMember(copy, 'keys');
    if (!Array.isArray(keys)) refuse('the answer is not a set of keys');
    const list = keys as unknown[];
    if (list.length > MAX_KEYS)
      refuse(`the answer has more than ${MAX_KEYS} keys`);
    const records = new Map<string, SecurityPublishedKey>();
    for (let index = 0; index < list.length; index++) {
      if (!Object.hasOwn(list, index))
        refuse(`key ${index + 1} is missing from the list`);
      const record = deriveKey(list[index], index + 1);
      if (!records.has(record._id)) records.set(record._id, record);
    }
    return [...records.values()];
  } catch (error) {
    throw new FrodoError(
      error instanceof KeyProblem
        ? `${READ_ERROR}: ${error.message}`
        : `${READ_ERROR}: the answer cannot be read`
    );
  }
}

/**
 * The published keys of the OAuth 2.0 provider of the realm of the state, as
 * the security source reads them. A realm without a provider answers 404 and
 * publishes no key; every other failure is an unreadable source (the root realm
 * of a Cloud deployment that refuses the read is one that does not offer it).
 *
 * @internal
 * @param options - The state view of the realm.
 * @param reader - The read of the published keys, replaced in tests.
 * @returns One derived record for each use, type and size of key.
 * @throws SecuritySourceNotApplicableError in the root realm of Cloud when the read is refused.
 * @throws FrodoError if the keys cannot be read.
 */
export async function readPublishedKeysSecuritySource(
  { state }: { state: State },
  reader: typeof getJwkSet = getJwkSet
): Promise<SecurityPublishedKey[]> {
  let answer: unknown;
  try {
    answer = await reader({ state });
  } catch (error) {
    if (securityIsNotFound(error)) return [];
    throw (
      securityNotApplicable(error, state) ??
      securityReadFailure(READ_ERROR, error)
    );
  }
  return derivePublishedKeys(answer);
}
