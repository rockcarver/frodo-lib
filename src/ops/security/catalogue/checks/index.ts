import type { SecurityCheck } from '../../SecurityTypes';
import authnDefaultJourneyUnprotected from './authn-settings/authn.default-journey-unprotected.json' with { type: 'json' };
import authnDemoKeyAlias from './authn-settings/authn.demo-key-alias.json' with { type: 'json' };
import authnLockoutAttemptsNotStored from './authn-settings/authn.lockout-attempts-not-stored.json' with { type: 'json' };
import authnLockoutCountHigh from './authn-settings/authn.lockout-count-high.json' with { type: 'json' };
import authnLockoutCustomAttributeOrphaned from './authn-settings/authn.lockout-custom-attribute-orphaned.json' with { type: 'json' };
import authnLockoutDisabled from './authn-settings/authn.lockout-disabled.json' with { type: 'json' };
import authnLockoutIneffective from './authn-settings/authn.lockout-ineffective.json' with { type: 'json' };
import authnLockoutWarningEnumeration from './authn-settings/authn.lockout-warning-enumeration.json' with { type: 'json' };
import authnLockoutWindowShort from './authn-settings/authn.lockout-window-short.json' with { type: 'json' };
import authnTreeCookieNotHttponly from './authn-settings/authn.tree-cookie-not-httponly.json' with { type: 'json' };
import envCertificateExpired from './env-certificates/env.certificate-expired.json' with { type: 'json' };
import envCertificateExpiring from './env-certificates/env.certificate-expiring.json' with { type: 'json' };
import idmAccessPolicyWildcard from './idm-access/idm.access-policy-wildcard.json' with { type: 'json' };
import journeyAccountChangeUngatedSessionBound from './journeys/journey.account-change-ungated-session-bound.json' with { type: 'json' };
import journeyAccountChangeUngated from './journeys/journey.account-change-ungated.json' with { type: 'json' };
import journeyCustomGateUndeclared from './journeys/journey.custom-gate-undeclared.json' with { type: 'json' };
import journeyEmailLinkNotBound from './journeys/journey.email-link-not-bound.json' with { type: 'json' };
import journeyGateConditionReachesSuccess from './journeys/journey.gate-condition-reaches-success.json' with { type: 'json' };
import journeyGateOutcomeReachesSuccess from './journeys/journey.gate-outcome-reaches-success.json' with { type: 'json' };
import journeyInnerJourneyDirectlyCallable from './journeys/journey.inner-journey-directly-callable.json' with { type: 'json' };
import journeyLockoutNotEnforced from './journeys/journey.lockout-not-enforced.json' with { type: 'json' };
import journeyLockoutUnboundedGuessing from './journeys/journey.lockout-unbounded-guessing.json' with { type: 'json' };
import journeyLockoutUnlockUnconditional from './journeys/journey.lockout-unlock-unconditional.json' with { type: 'json' };
import journeyNoAntiAutomationSignal from './journeys/journey.no-anti-automation-signal.json' with { type: 'json' };
import journeyOpenRegistrationSession from './journeys/journey.open-registration-session.json' with { type: 'json' };
import journeySessionBoundUngated from './journeys/journey.session-bound-ungated.json' with { type: 'json' };
import journeySessionGateUnverifiable from './journeys/journey.session-gate-unverifiable.json' with { type: 'json' };
import journeySessionNotGatedNoSubject from './journeys/journey.session-not-gated-no-subject.json' with { type: 'json' };
import journeySessionNotGated from './journeys/journey.session-not-gated.json' with { type: 'json' };
import oauth2ClientEncryptionQuantumVulnerable from './oauth2-clients/oauth2.client.encryption-quantum-vulnerable.json' with { type: 'json' };
import oauth2ClientEncryptionRsa15 from './oauth2-clients/oauth2.client.encryption-rsa1-5.json' with { type: 'json' };
import oauth2ClientIdtokenNotEncrypted from './oauth2-clients/oauth2.client.idtoken-not-encrypted.json' with { type: 'json' };
import oauth2ClientIdtokenSigningQuantumVulnerable from './oauth2-clients/oauth2.client.idtoken-signing-quantum-vulnerable.json' with { type: 'json' };
import oauth2ClientImplicitGrant from './oauth2-clients/oauth2.client.implicit-grant.json' with { type: 'json' };
import oauth2ClientInsecureRedirect from './oauth2-clients/oauth2.client.insecure-redirect.json' with { type: 'json' };
import oauth2ClientJwksUriNotHttps from './oauth2-clients/oauth2.client.jwks-uri-not-https.json' with { type: 'json' };
import oauth2ClientPasswordGrant from './oauth2-clients/oauth2.client.password-grant.json' with { type: 'json' };
import oauth2PasswordGrantDoor from './oauth2-clients/oauth2.password-grant-door.json' with { type: 'json' };
import oauth2JwksEncryptionKeyQuantumVulnerable from './oauth2-jwks/oauth2.jwks-encryption-key-quantum-vulnerable.json' with { type: 'json' };
import oauth2JwksRsaKeyShort from './oauth2-jwks/oauth2.jwks-rsa-key-short.json' with { type: 'json' };
import oauth2JwksSigningKeyQuantumVulnerable from './oauth2-jwks/oauth2.jwks-signing-key-quantum-vulnerable.json' with { type: 'json' };
import oauth2AccessTokenSigningQuantumVulnerable from './oauth2-provider/oauth2.access-token-signing-quantum-vulnerable.json' with { type: 'json' };
import oauth2PkceNotEnforced from './oauth2-provider/oauth2.pkce-not-enforced.json' with { type: 'json' };
import passwordMinLength from './password-policy/password.min-length.json' with { type: 'json' };
import passwordNoDictionary from './password-policy/password.no-dictionary.json' with { type: 'json' };
import passwordNoRepeatedCharacters from './password-policy/password.no-repeated-characters.json' with { type: 'json' };
import samlEncryptionQuantumVulnerable from './saml-entities/saml.encryption-quantum-vulnerable.json' with { type: 'json' };
import samlSignatureSha1 from './saml-entities/saml.signature-sha1.json' with { type: 'json' };
import samlSigningQuantumVulnerable from './saml-entities/saml.signing-quantum-vulnerable.json' with { type: 'json' };
import secretsMappingSecretMissing from './secret-mapping-targets/secrets.mapping-secret-missing.json' with { type: 'json' };
import secretsEncryptionMappingQuantumVulnerable from './secret-mappings/secrets.encryption-mapping-quantum-vulnerable.json' with { type: 'json' };
import secretsSigningMappingQuantumVulnerable from './secret-mappings/secrets.signing-mapping-quantum-vulnerable.json' with { type: 'json' };
import sessionIdleTimeoutLong from './session-service/session.idle-timeout-long.json' with { type: 'json' };
import sessionMaxTimeLong from './session-service/session.max-time-long.json' with { type: 'json' };

/** Complete bundled check set, assembled from individually maintained data files. */
export const BUILTIN_SECURITY_CHECKS = [
  authnLockoutDisabled,
  authnLockoutIneffective,
  authnLockoutCountHigh,
  authnLockoutWindowShort,
  authnLockoutWarningEnumeration,
  authnLockoutAttemptsNotStored,
  authnLockoutCustomAttributeOrphaned,
  authnTreeCookieNotHttponly,
  authnDemoKeyAlias,
  authnDefaultJourneyUnprotected,
  sessionIdleTimeoutLong,
  sessionMaxTimeLong,
  oauth2PkceNotEnforced,
  oauth2ClientIdtokenNotEncrypted,
  oauth2ClientInsecureRedirect,
  oauth2ClientImplicitGrant,
  oauth2ClientPasswordGrant,
  oauth2PasswordGrantDoor,
  passwordMinLength,
  passwordNoRepeatedCharacters,
  passwordNoDictionary,
  journeyGateOutcomeReachesSuccess,
  journeySessionNotGated,
  journeySessionNotGatedNoSubject,
  journeyInnerJourneyDirectlyCallable,
  journeyOpenRegistrationSession,
  journeySessionBoundUngated,
  journeyGateConditionReachesSuccess,
  journeySessionGateUnverifiable,
  journeyCustomGateUndeclared,
  journeyEmailLinkNotBound,
  journeyLockoutUnlockUnconditional,
  journeyAccountChangeUngated,
  journeyAccountChangeUngatedSessionBound,
  journeyNoAntiAutomationSignal,
  journeyLockoutUnboundedGuessing,
  journeyLockoutNotEnforced,
  oauth2AccessTokenSigningQuantumVulnerable,
  oauth2ClientIdtokenSigningQuantumVulnerable,
  oauth2ClientEncryptionQuantumVulnerable,
  oauth2ClientEncryptionRsa15,
  oauth2ClientJwksUriNotHttps,
  idmAccessPolicyWildcard,
  envCertificateExpired,
  envCertificateExpiring,
  oauth2JwksSigningKeyQuantumVulnerable,
  oauth2JwksEncryptionKeyQuantumVulnerable,
  oauth2JwksRsaKeyShort,
  samlSignatureSha1,
  samlSigningQuantumVulnerable,
  samlEncryptionQuantumVulnerable,
  secretsSigningMappingQuantumVulnerable,
  secretsEncryptionMappingQuantumVulnerable,
  secretsMappingSecretMissing,
] as unknown as SecurityCheck[];
