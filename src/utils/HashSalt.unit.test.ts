/**
 * Run tests
 *
 *        npm run test:only HashSalt.unit
 *
 * The hash salt of an OAuth2 provider, which a write of the provider sends back:
 * what a person reads of the request, curl output and recordings, never holds it.
 */
import { redactRecordedSecrets } from './RecordingSecrets';
import { maskRequestBody } from './RequestOutputUtils';

const SALT = 'placeholder-hash-salt-value-0001';
const body = () => ({
  advancedOAuth2Config: { hashSalt: SALT, codeVerifierEnforced: 'true' },
});
const URL =
  'https://example.invalid/am/json/realms/root/realms/alpha/realm-config/services/oauth-oidc';

describe('the hash salt of an OAuth2 provider', () => {
  it('is masked in the body that curl output shows', () => {
    const shown = JSON.stringify(maskRequestBody(body(), URL).data);
    expect(shown).not.toContain(SALT);
    expect(shown).toContain('codeVerifierEnforced');
  });

  it('is taken out of a recording, request and answer', () => {
    const entry = {
      request: {
        url: URL,
        method: 'PUT',
        headers: [],
        postData: { text: JSON.stringify(body()) },
      },
      response: {
        headers: [],
        content: { text: JSON.stringify(body()) },
      },
    };
    redactRecordedSecrets(entry);
    expect(JSON.stringify(entry)).not.toContain(SALT);
  });
});
