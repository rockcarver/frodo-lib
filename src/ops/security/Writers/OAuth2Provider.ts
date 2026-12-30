import type { OAuth2ProviderSkeleton } from '../../../api/OAuth2ProviderApi';
import type { State } from '../../../shared/State';
import { readVersionsOfSecret } from '../../cloud/SecretsOps';
import { FrodoError, isNotFoundError } from '../../FrodoError';
import { updateOAuth2Provider } from '../../OAuth2ProviderOps';
import { readSecretStoreMapping } from '../../SecretStoreOps';
import { securityOwnMember } from '../Safety';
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

const HOW = `Create a secret of your own and map it to the label in this realm, then try again: \
'frodo esv secret create -i esv-oauth2-token-signing --encoding base64hmac -f <file with a random key in base64> <host>' and \
'frodo secretstore mapping create -i ${ESV_STORE} -s ${HMAC_LABEL} -a esv-oauth2-token-signing <host> <realm>'.`;
const DANGER =
  'without it AM may sign HS256 access tokens with its publicly known demo key, which would let anyone forge them';
const NO_OWN_SECRET = `Nothing was changed: the realm has no ESV secret of its own, with an enabled version, mapped to the secret label ${HMAC_LABEL}, and ${DANGER}. ${HOW}`;
const NOT_CHECKED = `Nothing was changed: it could not be checked that the realm has a secret of its own mapped to the secret label ${HMAC_LABEL}, and ${DANGER}. ${HOW}`;

/**
 * Why the realm may not be switched to HS256, or `undefined` when it may: the
 * label of the HMAC secret is mapped in the ESV secret store of the realm, and
 * the active alias (the first one) names an ESV secret that has an enabled
 * version. Only the mapping and the list of versions are read, never a value,
 * and nothing is created or changed. A read that fails, or an answer that is
 * not what it should be, refuses.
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
      return NOT_CHECKED;
    const active = securityOwnMember(aliases, '0');
    if (typeof active !== 'string' || !ESV_SECRET_NAME.test(active))
      return NO_OWN_SECRET;
    const versions: unknown = await readVersionsOfSecret({
      secretId: active,
      state,
    });
    if (!Array.isArray(versions)) return NOT_CHECKED;
    return versions.some(
      (version) => securityOwnMember(version, 'status') === 'ENABLED'
    )
      ? undefined
      : NO_OWN_SECRET;
  } catch (error) {
    // no mapping, or no secret of that name
    return isNotFoundError(error) ? NO_OWN_SECRET : NOT_CHECKED;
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
