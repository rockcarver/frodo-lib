import { deriveState, type State } from '../../../shared/State';
import { FrodoError } from '../../FrodoError';
import type {
  SecurityScope,
  SecuritySourceName,
  SecuritySourceReader,
} from '../SecurityTypes';
import { readAuthenticationSecuritySourceWithDefaultJourney } from './AuthenticationSettings';
import { readEnvCertificatesSecuritySource } from './EnvCertificates';
import { readIdmAccessSecuritySource } from './IdmAccess';
import {
  readJourneysSecuritySource,
  type JourneysReadCoverage,
} from './Journeys';
import { readClientsSecuritySourceWithDefaultJourney } from './OAuth2Clients';
import { readProviderSecuritySource } from './OAuth2Provider';
import { readPasswordSecuritySource } from './PasswordPolicy';
import { readPublishedKeysSecuritySource } from './PublishedKeys';
import { readSamlEntitiesSecuritySource } from './SamlEntities';
import {
  readSecretMappingsSecuritySource,
  readSecretMappingTargetsSecuritySource,
} from './SecretMappings';
import { readSessionSecuritySource } from './SessionService';

/** The sentence of the refusal to read a source of the component `am` without a realm. */
export const SECURITY_SOURCE_NEEDS_REALM =
  'A source of Access Management is read for one realm, and no realm was given';

/**
 * Construct the reader used by a security scan. A source of the component `am`
 * is read for one realm, and a reader that was made without a realm refuses it
 * with a fixed text (the scan reports the source as unreadable); a source of
 * any other component belongs to no realm and is read without one. A source
 * that judges a date (the certificates) judges it at `now`, the current time
 * when it is left out. A scope,
 * the second argument of the reader, narrows the read of the `journeys` source
 * to the journeys it names; every other source ignores it. `onCoverage` is told
 * what each read of the `journeys` source did (whether it was scoped, widened or
 * limited): the answer of a reader holds the records only. `onUnknownSecretLabels`
 * is told, after each read of the `secret-mappings` source, how many mappings have
 * a label that the library cannot judge. A read that fails tells nobody, and an
 * observer that throws, rejects or is no function changes nothing that was read.
 */
export function createSecuritySourceReader({
  realm,
  state,
  onCoverage,
  onUnknownSecretLabels,
  now,
}: {
  realm?: string;
  state: State;
  onCoverage?: (coverage: JourneysReadCoverage) => void;
  onUnknownSecretLabels?: (count: number) => void;
  now?: Date;
}): SecuritySourceReader {
  // Readers resolve realms from state, so use a view rather than mutating the
  // authenticated global state while one or more scans are in flight.
  const realmState =
    realm === undefined
      ? undefined
      : deriveState(state, { getRealm: () => realm });
  return (source: SecuritySourceName, scope?: SecurityScope) => {
    if (source === 'idm-access') return readIdmAccessSecuritySource({ state });
    if (source === 'env-certificates')
      return readEnvCertificatesSecuritySource({ state, now });
    if (realmState === undefined)
      throw new FrodoError(SECURITY_SOURCE_NEEDS_REALM);
    switch (source) {
      case 'authn-settings':
        return readAuthenticationSecuritySourceWithDefaultJourney({
          state: realmState,
        });
      case 'session-service':
        return readSessionSecuritySource({ state: realmState });
      case 'oauth2-provider':
        return readProviderSecuritySource({ state: realmState });
      case 'oauth2-clients':
        return readClientsSecuritySourceWithDefaultJourney({
          state: realmState,
        });
      case 'password-policy':
        return readPasswordSecuritySource({ realm, state: realmState });
      case 'journeys':
        return readJourneysSecuritySource({
          state: realmState,
          scope,
          onCoverage,
        });
      case 'oauth2-jwks':
        return readPublishedKeysSecuritySource({ state: realmState });
      case 'saml-entities':
        return readSamlEntitiesSecuritySource({ state: realmState });
      case 'secret-mappings':
        return readSecretMappingsSecuritySource({
          state: realmState,
          onUnknownLabels: onUnknownSecretLabels,
        });
      case 'secret-mapping-targets':
        return readSecretMappingTargetsSecuritySource({ state: realmState });
    }
  };
}
