import type { OAuth2ProviderSkeleton } from '../../../api/OAuth2ProviderApi';
import type { State } from '../../../shared/State';
import { readSecret, readVersionsOfSecret } from '../../cloud/SecretsOps';
import { FrodoError, isNotFoundError } from '../../FrodoError';
import { updateOAuth2Provider } from '../../OAuth2ProviderOps';
import { readSecretStoreMapping } from '../../SecretStoreOps';
import { securityOwnMember } from '../Safety';
import { securityReadCause } from '../Sources/Cause';
import { readProviderSecuritySource } from '../Sources/OAuth2Provider';
import {
  readStoredProviderSecuritySource,
  SECURITY_PROVIDER_CLIENT_OVERRIDES,
} from '../Sources/OAuth2ProviderStored';
import type { SecuritySourceWriter } from './index';

const NOT_AN_OBJECT = 'The OAuth2 provider is not an object';

const SIGNING_PATH = 'advancedOAuth2Config.tokenSigningAlgorithm';
const HMAC_LABEL = 'am.services.oauth2.stateless.signing.HMAC';
/** The secret store of a realm of Cloud, the one whose aliases name ESV secrets. */
const ESV_STORE = 'ESV';
const ESV_STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';
/** A name of an ESV secret; nothing else is put into the address of a request. */
const ESV_SECRET_NAME = /^esv-[A-Za-z0-9_-]{1,200}$/;

const DANGER =
  'without it AM may sign HS256 access tokens with its publicly known demo key, which would let anyone forge them';
const NEEDED = `an ESV secret of its own, with the encoding base64hmac, not used in placeholders and with an enabled version, mapped to the secret label ${HMAC_LABEL}`;
const NO_OWN_SECRET = `Nothing was changed: the realm has no ${NEEDED.slice(3)}, and ${DANGER}. Create such a secret, holding a long random key, map it to the label in this realm, and try again.`;
const WRONG_KIND = `Nothing was changed: the ESV secret mapped to the secret label ${HMAC_LABEL} does not have the encoding base64hmac, or it may be used in placeholders. The label needs ${NEEDED}: with another secret it is not known what AM signs with, which could be its publicly known demo key.`;

/** The refusal of a read that failed or answered something else than asked: whether the secret is there is not known. */
const notRead = (failure?: unknown): string => {
  const cause = failure === undefined ? '' : securityReadCause(failure);
  const allow = cause.includes('HTTP 403')
    ? ' The account must be allowed to read the secret mappings of the realm and ESV secrets (scope fr:idc:esv:read).'
    : '';
  return `Nothing was changed: it could not be read whether the realm has a secret of its own mapped to the secret label ${HMAC_LABEL}${cause}, and ${DANGER}.${allow} Try again when it can be read.`;
};

/**
 * Why the realm may not be switched to HS256, or `undefined` when it may: the
 * label of the HMAC secret is mapped in the ESV secret store of the realm, the
 * active alias (the first one) names an ESV secret with the encoding
 * `base64hmac` that is not used in placeholders, and that secret has an enabled
 * version. Only the mapping, the description of the secret and the list of its
 * versions are read, never a value, and nothing is created or changed. A read
 * that fails, or an answer that is not what it should be, refuses.
 */
async function hmacSecretProblem(state: State): Promise<string | undefined> {
  try {
    const mapping = await readSecretStoreMapping({
      secretStoreId: ESV_STORE,
      secretStoreTypeId: ESV_STORE_TYPE,
      secretId: HMAC_LABEL,
      globalConfig: false,
      state,
    });
    const aliases = securityOwnMember(mapping, 'aliases');
    if (
      securityOwnMember(mapping, 'secretId') !== HMAC_LABEL ||
      !Array.isArray(aliases)
    )
      return notRead();
    const active = securityOwnMember(aliases, '0');
    if (typeof active !== 'string' || !ESV_SECRET_NAME.test(active))
      return NO_OWN_SECRET;
    const secret: unknown = await readSecret({ secretId: active, state });
    const encoding = securityOwnMember(secret, 'encoding');
    const inPlaceholders = securityOwnMember(secret, 'useInPlaceholders');
    if (typeof encoding !== 'string' || typeof inPlaceholders !== 'boolean')
      return notRead();
    if (encoding !== 'base64hmac' || inPlaceholders) return WRONG_KIND;
    const versions: unknown = await readVersionsOfSecret({
      secretId: active,
      state,
    });
    if (!Array.isArray(versions)) return notRead();
    return versions.some(
      (version) => securityOwnMember(version, 'status') === 'ENABLED'
    )
      ? undefined
      : NO_OWN_SECRET;
  } catch (error) {
    // no mapping, or no secret of that name
    return isNotFoundError(error) ? NO_OWN_SECRET : notRead(error);
  }
}

/**
 * The writer of the security source `oauth2-provider`: the OAuth2 provider of
 * one realm, which the tenant keeps as one object. It reads the whole object as
 * the reader of the source does, and it sends the whole object back with one
 * request, without its revision (`_rev`). No `If-Match` is sent, so a change
 * that someone else makes between the read and the write is not seen.
 *
 * The object holds `advancedOAuth2Config.hashSalt`, which the platform answers
 * on a read; it is sent back as it was read, and the read-back proves that it
 * did not change (see the decision record about it).
 *
 * A change of the token signing algorithm to HS256 is made only when the realm
 * has a secret of its own for it (`requirement`, asked before the journal is
 * written).
 *
 * @internal
 * @param options - The state, already set to the realm.
 * @returns The writer.
 */
export function createOAuth2ProviderWriter({
  state,
}: {
  state: State;
}): SecuritySourceWriter {
  const refuse = (whole: unknown): string | undefined =>
    whole === null || typeof whole !== 'object' || Array.isArray(whole)
      ? NOT_AN_OBJECT
      : undefined;
  return {
    // what the plan is made from, as a scan reads it
    read: () => readProviderSecuritySource({ state }),
    // the stored object alone: the read-back and a revert need no read of the clients
    readStored: () => readStoredProviderSecuritySource({ state }),
    // what the source derived from the clients is no part of the stored object
    storedOf: (data) => {
      if (refuse(data)) return data;
      const provider = { ...(data as Record<string, unknown>) };
      delete provider[SECURITY_PROVIDER_CLIENT_OVERRIDES];
      return provider;
    },
    refuse,
    requirement: async (changes) =>
      changes.some(
        (change) => change.path === SIGNING_PATH && change.to === 'HS256'
      )
        ? hmacSecretProblem(state)
        : undefined,
    async write(whole: unknown): Promise<void> {
      const problem = refuse(whole);
      if (problem) throw new FrodoError(problem);
      // the revision is left out by the request; the answer is not trusted: a read follows
      await updateOAuth2Provider({
        providerData: whole as OAuth2ProviderSkeleton,
        state,
      });
    },
  };
}
