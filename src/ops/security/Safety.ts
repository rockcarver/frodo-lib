import type { SecuritySourceName } from './SecurityTypes';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

/** Safe property paths whose values are approved for security findings/plans. */
export const SAFE_SECURITY_PATHS: Record<
  SecuritySourceName,
  ReadonlySet<string>
> = {
  'authn-settings': new Set([
    'accountlockout.loginFailureLockoutMode',
    'accountlockout.loginFailureCount',
    'trees.authenticationTreeCookieHttpOnly',
    'security.keyAlias',
  ]),
  'session-service': new Set(['maxIdleTime', 'maxSessionTime']),
  'oauth2-provider': new Set(['advancedOAuth2Config.codeVerifierEnforced']),
  'oauth2-clients': new Set([
    'advancedOAuth2ClientConfig.grantTypes',
    'coreOAuth2ClientConfig.redirectionUris',
    'coreOAuth2ClientConfig.scopes',
    'signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
  ]),
  'password-policy': new Set([
    'minPasswordLength',
    'validator',
    'validator.type',
    'type',
  ]),
};

/** Reject path traversal outside owned data and prototype-mutating keys. */
export function securityPathProblem(path: unknown): string | null {
  if (typeof path !== 'string' || !path.length)
    return 'a non-empty path is required';
  if (path === '.') return 'whole-object paths are not allowed';
  if (path.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment)))
    return `path contains a forbidden segment: ${path}`;
  return null;
}

/** Validate a property whose value may enter a finding or mitigation plan. */
export function safeSecurityPathProblem(
  source: SecuritySourceName,
  path: unknown
): string | null {
  const structural = securityPathProblem(path);
  if (structural) return structural;
  if (!SAFE_SECURITY_PATHS[source].has(path as string))
    return `path is not registered as safe for ${source}: ${path}`;
  return null;
}

/** Keep finding evidence to scalar values and arrays of scalar values. */
export function safeSecurityEvidenceValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeSecurityEvidenceValue);
  if (
    value === null ||
    value === undefined ||
    ['string', 'number', 'boolean'].includes(typeof value)
  )
    return value;
  return '[object omitted]';
}
