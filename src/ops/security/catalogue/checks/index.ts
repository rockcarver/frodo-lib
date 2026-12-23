import type { SecurityCheck } from '../../SecurityTypes';
import authnDemoKeyAlias from './authn-settings/authn.demo-key-alias.json' with { type: 'json' };
import authnLockoutDisabled from './authn-settings/authn.lockout-disabled.json' with { type: 'json' };
import authnTreeCookieNotHttponly from './authn-settings/authn.tree-cookie-not-httponly.json' with { type: 'json' };
import journeyCustomGateUndeclared from './journeys/journey.custom-gate-undeclared.json' with { type: 'json' };
import journeyEmailLinkNotBound from './journeys/journey.email-link-not-bound.json' with { type: 'json' };
import journeyGateConditionReachesSuccess from './journeys/journey.gate-condition-reaches-success.json' with { type: 'json' };
import journeyGateOutcomeReachesSuccess from './journeys/journey.gate-outcome-reaches-success.json' with { type: 'json' };
import journeyInnerJourneyDirectlyCallable from './journeys/journey.inner-journey-directly-callable.json' with { type: 'json' };
import journeyOpenRegistrationSession from './journeys/journey.open-registration-session.json' with { type: 'json' };
import journeySessionBoundUngated from './journeys/journey.session-bound-ungated.json' with { type: 'json' };
import journeySessionGateUnverifiable from './journeys/journey.session-gate-unverifiable.json' with { type: 'json' };
import journeySessionNotGatedNoSubject from './journeys/journey.session-not-gated-no-subject.json' with { type: 'json' };
import journeySessionNotGated from './journeys/journey.session-not-gated.json' with { type: 'json' };
import oauth2ClientIdtokenNotEncrypted from './oauth2-clients/oauth2.client.idtoken-not-encrypted.json' with { type: 'json' };
import oauth2ClientImplicitGrant from './oauth2-clients/oauth2.client.implicit-grant.json' with { type: 'json' };
import oauth2ClientInsecureRedirect from './oauth2-clients/oauth2.client.insecure-redirect.json' with { type: 'json' };
import oauth2ClientPasswordGrant from './oauth2-clients/oauth2.client.password-grant.json' with { type: 'json' };
import oauth2PkceNotEnforced from './oauth2-provider/oauth2.pkce-not-enforced.json' with { type: 'json' };
import passwordMinLength from './password-policy/password.min-length.json' with { type: 'json' };
import passwordNoDictionary from './password-policy/password.no-dictionary.json' with { type: 'json' };
import passwordNoRepeatedCharacters from './password-policy/password.no-repeated-characters.json' with { type: 'json' };
import sessionIdleTimeoutLong from './session-service/session.idle-timeout-long.json' with { type: 'json' };
import sessionMaxTimeLong from './session-service/session.max-time-long.json' with { type: 'json' };

/** Complete bundled check set, assembled from individually maintained data files. */
export const BUILTIN_SECURITY_CHECKS = [
  authnLockoutDisabled,
  authnTreeCookieNotHttponly,
  authnDemoKeyAlias,
  sessionIdleTimeoutLong,
  sessionMaxTimeLong,
  oauth2PkceNotEnforced,
  oauth2ClientIdtokenNotEncrypted,
  oauth2ClientInsecureRedirect,
  oauth2ClientImplicitGrant,
  oauth2ClientPasswordGrant,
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
] as unknown as SecurityCheck[];
