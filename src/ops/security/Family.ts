const FAMILY_NAMES: Record<string, string> = {
  ADM: 'Administration',
  ATH: 'Authentication',
  ENV: 'Environment configuration',
  ESV: 'Environment secrets and variables',
  FED: 'Federation (SAML)',
  IDM: 'Identity management',
  JRN: 'Journeys',
  KEY: 'Keys and certificates',
  LOG: 'Logging and audit',
  OA2: 'OAuth 2.0 / OpenID Connect',
  PWD: 'Password policy',
  SCR: 'Scripts',
  SES: 'Session',
};

/** Human-readable family text with the stable catalogue code retained. */
export function securityFamilyLabel(family: string): string {
  const name =
    FAMILY_NAMES[family] ?? (family.startsWith('X') ? 'Custom' : family);
  return `${name} (${family})`;
}
