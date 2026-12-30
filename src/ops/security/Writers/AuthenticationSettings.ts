import type { AuthenticationSettingsSkeleton } from '../../../api/AuthenticationSettingsApi';
import type { State } from '../../../shared/State';
import {
  refuseSharedSecretInTheClear,
  updateAuthenticationSettings,
} from '../../AuthenticationSettingsOps';
import { FrodoError } from '../../FrodoError';
import { readAuthenticationSecuritySource } from '../Sources/AuthenticationSettings';
import type { SecuritySourceWriter } from './index';

const NOT_AN_OBJECT = 'The authentication settings are not an object';

/**
 * The writer of the security source `authn-settings`: the authentication
 * settings of one realm, which the tenant keeps as one object. It reads the
 * whole object as the reader of the source does, and it sends the whole object
 * back with one request, for the realm of the state it is given and never for
 * the global settings. It sends the object that it is given and decides
 * nothing about the change: the code of this folder builds the object from a
 * fresh read and proves it. It refuses a shared secret in the clear, which the
 * caller asks about first (see `refuse`) and which `write` checks again before
 * it sends anything.
 *
 * The revision of the object (`_rev`) is left out of what is sent, as a push of
 * the settings does: Access Management was seen to refuse a body that holds it
 * (HTTP 400, "Invalid attribute specified"). No `If-Match` is sent, so a change
 * that someone else makes between the read and the write is not seen.
 *
 * @internal
 * @param options - The state, already set to the realm.
 * @returns The writer.
 */
export function createAuthenticationSettingsWriter({
  state,
}: {
  state: State;
}): SecuritySourceWriter {
  const refuse = (whole: unknown): string | undefined =>
    whole === null || typeof whole !== 'object' || Array.isArray(whole)
      ? NOT_AN_OBJECT
      : // the sentence of the rule names the places that are refused and never a value
        refuseSharedSecretInTheClear(whole as Record<string, unknown>);
  return {
    read: () => readAuthenticationSecuritySource({ state }),
    refuse,
    async write(whole: unknown): Promise<void> {
      const problem = refuse(whole);
      if (problem) throw new FrodoError(problem);
      const settings = { ...(whole as Record<string, unknown>) };
      delete settings._rev;
      // the answer of the platform is not trusted: a read follows
      await updateAuthenticationSettings({
        settings: settings as AuthenticationSettingsSkeleton,
        globalConfig: false,
        state,
      });
    },
  };
}
