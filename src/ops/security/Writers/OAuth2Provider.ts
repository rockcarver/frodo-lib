import type { OAuth2ProviderSkeleton } from '../../../api/OAuth2ProviderApi';
import type { State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import { updateOAuth2Provider } from '../../OAuth2ProviderOps';
import {
  readProviderSecuritySource,
  SECURITY_PROVIDER_CLIENT_OVERRIDES,
} from '../Sources/OAuth2Provider';
import type { SecuritySourceWriter } from './index';

const NOT_AN_OBJECT = 'The OAuth2 provider is not an object';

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
    read: () => readProviderSecuritySource({ state }),
    refuse,
    async write(whole: unknown): Promise<void> {
      const problem = refuse(whole);
      if (problem) throw new FrodoError(problem);
      // what the source derived from the clients is no part of the stored object
      const provider = { ...(whole as Record<string, unknown>) };
      delete provider[SECURITY_PROVIDER_CLIENT_OVERRIDES];
      // the revision is left out by the request; the answer is not trusted: a read follows
      await updateOAuth2Provider({
        providerData: provider as OAuth2ProviderSkeleton,
        state,
      });
    },
  };
}
