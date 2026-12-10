import { deriveState, type State } from '../../../shared/State';
import type {
  SecuritySourceName,
  SecuritySourceReader,
} from '../SecurityTypes';
import { readAuthenticationSecuritySource } from './AuthenticationSettings';
import { readJourneysSecuritySource } from './Journeys';
import { readClientsSecuritySource } from './OAuth2Clients';
import { readProviderSecuritySource } from './OAuth2Provider';
import { readPasswordSecuritySource } from './PasswordPolicy';
import { readSessionSecuritySource } from './SessionService';

/** Construct the reader used by a security scan for one realm. */
export function createSecuritySourceReader({
  realm,
  state,
}: {
  realm: string;
  state: State;
}): SecuritySourceReader {
  // Readers resolve realms from state, so use a view rather than mutating the
  // authenticated global state while one or more scans are in flight.
  state = deriveState(state, { getRealm: () => realm });
  return (source: SecuritySourceName) => {
    switch (source) {
      case 'authn-settings':
        return readAuthenticationSecuritySource({ state });
      case 'session-service':
        return readSessionSecuritySource({ state });
      case 'oauth2-provider':
        return readProviderSecuritySource({ state });
      case 'oauth2-clients':
        return readClientsSecuritySource({ state });
      case 'password-policy':
        return readPasswordSecuritySource({ realm, state });
      case 'journeys':
        return readJourneysSecuritySource({ state });
    }
  };
}
