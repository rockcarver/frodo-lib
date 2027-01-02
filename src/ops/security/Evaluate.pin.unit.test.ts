/**
 * Run tests
 *
 *        npm run test:only Evaluate.pin
 *
 * A pin of what NAMES a finding: its id, its fingerprint and its identity.
 *
 * A baseline, an acknowledgement and a reader of the scan all find a finding
 * again by one of these three, so none of them may depend on what the finding
 * proposes to do about itself: not on the shape of its `mitigation`, not on the
 * number of plans that it lists, not on a level, not on a word of a plan. This
 * file holds, for every case of the golden test and so for every inline fixture
 * of every bundled check, one digest of the list of `{ id, fingerprint,
 * identity }` of the findings that the case makes, and one baseline that a scan
 * wrote before the finding listed more than one plan.
 *
 * The table `PIN` is append-only by design. A row that is there is never edited
 * and never removed (the first test counts the rows and looks for every one of
 * them among the golden cases). A change that moves a digest here has made an
 * id, a fingerprint or an identity depend on something else than what the
 * finding is, and every baseline that people hold stops matching: undo that
 * change. A golden case that is new (a new check, a new inline fixture, a new
 * probe) does not edit `PIN`: the slice that adds the case lists it in the
 * second table, `ADDED_LATER`, with one line that says why it is not pinned,
 * and the first test requires every golden case to be in one of the two tables.
 * The golden test next to it follows the whole report, so its digests move when
 * the report does, on purpose and with a line in the pull request; these do not.
 */
import { createHash } from 'node:crypto';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { runSecurityChecks } from './Evaluate';
import { securityFindingIdentity } from './Identity';
import { scanSecurity } from './SecurityOps';
import type { SecurityBaseline } from './SecurityTypes';

// The cases are the ones of the golden test, which builds them at the top of
// its module and registers its own tests below: the registration is left out
// here, so that the golden tests run in their own file only. Every function
// that registers a test is held back and counted while the module is imported,
// so that a registration other than `describe` at the top level of the golden
// test (one that would be left out here without a word) fails the last test.
const registering = [
  'describe',
  'it',
  'test',
  'beforeAll',
  'beforeEach',
  'afterAll',
  'afterEach',
] as const;
const globals = globalThis as unknown as Record<string, unknown>;
const real = new Map<string, unknown>(
  registering.map((name) => [name, globals[name]])
);
const heldBack: string[] = [];
for (const name of registering)
  globals[name] = () => {
    heldBack.push(name);
  };
const { goldenCases } = await import('./Evaluate.golden.unit.test').finally(
  () => {
    for (const [name, original] of real) globals[name] = original;
  }
);

const policy = policyJson as Record<string, unknown>;

/** The digest of a list: 20 characters of the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20);

/** What names the findings of one case, in the order that the scan makes them. */
const namesOf = async (entry: (typeof goldenCases)[number]) => {
  const { check, data, params } = entry;
  const { findings } = await runSecurityChecks({
    checks: [check],
    policy,
    deployment: check.applies.deployments[0],
    realm: 'alpha',
    readSource: () => structuredClone(data),
    params: { [check.id]: params ?? {} },
  });
  return findings.map((finding) => ({
    id: finding.id,
    fingerprint: finding.fingerprint,
    identity: securityFindingIdentity(finding),
  }));
};

/** The digest of the names of the findings of every case, by the name of the case. Written on the code before a finding listed its mitigation as a list of plans. */
const PIN: Record<string, string> = {
  'authn.lockout-disabled: lockout off is a finding': '89ef913b9c3a98df6dec',
  'authn.lockout-disabled: lockout on is clean': '4f53cda18c2baa0c0354',
  'authn.tree-cookie-not-httponly: journey cookie readable by scripts':
    'e36e090602afa10f947a',
  'authn.tree-cookie-not-httponly: HttpOnly set is clean':
    '4f53cda18c2baa0c0354',
  'session.idle-timeout-long: 30 minutes exceeds the 15 minute default':
    '8cbd1d4643f3140237f1',
  'session.idle-timeout-long: 15 minutes is clean': '4f53cda18c2baa0c0354',
  'session.max-time-long: 8 hours exceeds the default': '88738bbd96be0a5758b0',
  'session.max-time-long: 2 hours is clean': '4f53cda18c2baa0c0354',
  'oauth2.pkce-not-enforced: PKCE off (string value as exported)':
    '56c5ef4453125cdcd58e',
  'oauth2.pkce-not-enforced: PKCE enforced': '4f53cda18c2baa0c0354',
  'oauth2.client.insecure-redirect: http redirect is a finding':
    'd67bfa5075239547ada7',
  'oauth2.client.insecure-redirect: https redirect is clean':
    '4f53cda18c2baa0c0354',
  'oauth2.client.insecure-redirect: an upper-case scheme is a finding':
    '923b6436125799717c77',
  'oauth2.client.insecure-redirect: a mixed-case scheme is a finding':
    '6b02fff8cf965efedaf9',
  'oauth2.client.insecure-redirect: a scheme after white space is a finding':
    'de08e741dadbaf5ff22e',
  'oauth2.client.insecure-redirect: a wildcard host is a finding':
    '6d4a26828ce0be5887f1',
  'oauth2.client.implicit-grant: implicit is removed, others kept':
    '4463b066fd2e8725e86b',
  'oauth2.client.implicit-grant: code flow only is clean':
    '4f53cda18c2baa0c0354',
  'oauth2.client.password-grant: password grant is a finding':
    '880598cb8b40d482cc6e',
  'oauth2.client.password-grant: implicit only is clean for this check':
    '4f53cda18c2baa0c0354',
  'password.min-length: 8 is raised to the policy default':
    '6ef1e099789082875036',
  'password.min-length: operator picks 14': '6ef1e099789082875036',
  'password.min-length: 16 is clean': '4f53cda18c2baa0c0354',
  'password.min-length: a disabled validator with 20 enforces nothing':
    'c1c43e05b7e487744959',
  'password.min-length: a disabled weak and an enabled strong validator is clean':
    '4f53cda18c2baa0c0354',
  'password.min-length: no length validator': '3d00d364609209b3b176',
  'password.min-length: an empty validator list': '89b9672ddb27e0346f7d',
  'password.min-length: no validator list': '89b9672ddb27e0346f7d',
  'password.min-length: a weak enabled validator beside a strong disabled one':
    'de20002fbbad62a26c56',
  'password.no-repeated-characters: policy lacks the validator':
    '7a146a343c5850c64d6a',
  'password.no-repeated-characters: policy has it': '4f53cda18c2baa0c0354',
  'password.no-repeated-characters: the validator is switched off':
    '3315616dedc0cce04c1e',
  'password.no-repeated-characters: an empty validator list':
    'bc4447af27906fe70813',
  'password.no-repeated-characters: no validator list': 'bc4447af27906fe70813',
  'password.no-dictionary: policy lacks the validator': '552b3d83bf01b3084f6d',
  'password.no-dictionary: policy has it': '4f53cda18c2baa0c0354',
  'password.no-dictionary: the validator is switched off':
    '09e2c4b0ec24386ae6c5',
  'password.no-dictionary: an empty validator list': '4831b4588bcf5d8d8182',
  'password.no-dictionary: no validator list': '4831b4588bcf5d8d8182',
  'journey.gate-outcome-reaches-success: a deny outcome that leads to Success is a finding':
    '6874a82d1fd43bb44899',
  'journey.gate-outcome-reaches-success: a gate wired correctly is clean':
    '4f53cda18c2baa0c0354',
  'journey.session-not-gated: the incident path is a finding':
    'e2dd9ae3c866f3515f89',
  'journey.session-not-gated: a journey that is used as an inner journey is still a finding':
    'be864ec191cb1d48636e',
  'journey.session-not-gated: a gated journey is clean': '4f53cda18c2baa0c0354',
  'journey.session-not-gated: a path past an opaque node is not definite':
    '4f53cda18c2baa0c0354',
  'journey.session-not-gated-no-subject: a path with no identity source and no caller is a finding':
    '4bb0d0643f9377a252d2',
  'journey.session-not-gated-no-subject: a gated journey is clean':
    '4f53cda18c2baa0c0354',
  'journey.inner-journey-directly-callable: an ungated fragment that another journey evaluates is a finding':
    'f4089363ab67e2dfd1eb',
  'journey.inner-journey-directly-callable: a fragment that is already inner only is clean':
    '4f53cda18c2baa0c0354',
  'journey.inner-journey-directly-callable: a gated journey that others evaluate is clean':
    '4f53cda18c2baa0c0354',
  'journey.open-registration-session: a path that creates an account and issues a session is a finding':
    'c2e09991ce2c4d9f19d8',
  'journey.open-registration-session: a gated registration is clean':
    '4f53cda18c2baa0c0354',
  'journey.open-registration-session: a registration that waits for a verified mailbox is gated, so it is clean':
    '4f53cda18c2baa0c0354',
  'journey.session-bound-ungated: an ungated path from Get Session Data is a finding':
    'a0ccb262e8459944e558',
  'journey.session-bound-ungated: a gated journey is clean':
    '4f53cda18c2baa0c0354',
  'journey.gate-condition-reaches-success: an expired outcome that leads to Success is a finding':
    'fab2709075d76eb44811',
  'journey.gate-condition-reaches-success: a gated journey is clean':
    '4f53cda18c2baa0c0354',
  'journey.session-gate-unverifiable: a path past an unknown node is a finding':
    '3227e521ad4fb34eecbc',
  'journey.session-gate-unverifiable: a gated journey is clean':
    '4f53cda18c2baa0c0354',
  'journey.custom-gate-undeclared: a decision-shaped unknown node is a finding':
    '776144307f0d2433ea1e',
  'journey.custom-gate-undeclared: a gated journey is clean':
    '4f53cda18c2baa0c0354',
  'authn.demo-key-alias: the demo key alias is a finding':
    'fbfa02f08b265970b6e5',
  'authn.demo-key-alias: another key alias is clean': '4f53cda18c2baa0c0354',
  'oauth2.client.idtoken-not-encrypted: an openid client without encryption is a finding':
    '4343ee4abf9610913072',
  'oauth2.client.idtoken-not-encrypted: an encrypting client is clean':
    '4f53cda18c2baa0c0354',
  'oauth2.client.password-grant: 1500 grant types and a 5000 character entry':
    'ed842dacffcf983c607c',
  'oauth2.client.implicit-grant: two clients whose ids differ beyond the cut':
    'da5fe20bcae61268f0c0',
  'oauth2.client.insecure-redirect: user info in an address':
    'cae9bedf73d5bf11f6e7',
  'probe set: a list that holds a template': '315d1fe2bba49161ab01',
  'probe set: a literal of 1400 items': '315d1fe2bba49161ab01',
  'probe set: a step that does not clear the finding': 'f0cf873e302070bf23bd',
  'probe remove-values: the values of a list': 'f0cf873e302070bf23bd',
  'probe remove-values: matching an expression': 'f0cf873e302070bf23bd',
  'probe remove-values: a list of 1500 items and a text of 5000 characters':
    '32865d4206b2e9ac8915',
  'probe add-element: a value that holds a template': '8e6c09d20289800dbfad',
  'probe when: a step that is left out': 'f0cf873e302070bf23bd',
  'probe set-in-element: an element chosen by a predicate':
    '8e6c09d20289800dbfad',
  'probe set-in-element: a hostile value and a long type':
    '8e6c09d20289800dbfad',
  'probe foreach: one step for each item that a where keeps':
    '8e6c09d20289800dbfad',
  'probe foreach: a step that turns the list into a scalar':
    '8e6c09d20289800dbfad',
  'probe select: the element that the evaluation selects':
    '26f268b6fb58d45ba60a',
  'probe manual: no script and a parameter': 'f0cf873e302070bf23bd',
  'probe add-element: a literal of 1200 items and 20 levels':
    '8e6c09d20289800dbfad',
  'probe set-in-element: a literal of 1200 items': '8e6c09d20289800dbfad',
  'probe set: a literal of 20 levels': '315d1fe2bba49161ab01',
  'probe remove-values: items that are lists and objects':
    'bd418814431858c15264',
  'probe set-in-element: an element that has a type and an id':
    '3027645ad7c165f03cc9',
  'probe set-in-element: an element that has an id and no type':
    'f32d52153edecc9fc866',
  'probe set-in-element: an element that has neither a type nor an id':
    'f32d52153edecc9fc866',
  'password.min-length: a parameter on its maximum': '89b9672ddb27e0346f7d',
  'password.min-length: a parameter on its minimum': '89b9672ddb27e0346f7d',
};

/** The number of rows that `PIN` was written with. A row is never removed, so this number never falls. */
const PIN_ROWS = 91;

/**
 * The golden cases that came after `PIN` was written: the name of the case, and
 * one line that says why it is not pinned. A slice that adds a golden case adds
 * its line here and never touches `PIN`.
 */
const ADDED_LATER: Record<string, string> = {
  'journey.gate-outcome-reaches-success: a deny outcome that leads to Success in a journey that another journey calls is a finding':
    'the levels of the journey checks came after the table was written',
  'journey.email-link-not-bound: a path past a link that is not bound is a finding':
    'the check of an email link that is not bound came after the table was written',
  'journey.email-link-not-bound: a journey whose link is bound is clean':
    'the check of an email link that is not bound came after the table was written',
  'journey.no-anti-automation-signal: a gated password login with no anti-automation signal is a finding':
    'the check of a password gate with no anti-automation signal came after the table was written',
  'journey.no-anti-automation-signal: no session is issued, but the password can still be sprayed: still a finding':
    'the check of a password gate with no anti-automation signal came after the table was written',
  "journey.no-anti-automation-signal: a CAPTCHA or other weak-signal node in the journey's own graph clears the finding":
    'the check of a password gate with no anti-automation signal came after the table was written',
  'journey.no-anti-automation-signal: a gate that is not one of the password node types (for example WebAuthn) is not reported':
    'the check of a password gate with no anti-automation signal came after the table was written',
  'journey.no-anti-automation-signal: a journey that is not gated is left to the other journey checks':
    'the check of a password gate with no anti-automation signal came after the table was written',
  'journey.no-anti-automation-signal: an inner tree that is not directly callable is not reported on its own':
    'the check of a password gate with no anti-automation signal came after the table was written',
  'journey.no-anti-automation-signal: a disabled journey is not reported':
    'the check of a password gate with no anti-automation signal came after the table was written',
  'oauth2.access-token-signing-quantum-vulnerable: client-side tokens signed with RSA':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.access-token-signing-quantum-vulnerable: the flag as text':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.access-token-signing-quantum-vulnerable: server-side tokens, but a client overrides to client-side tokens':
    'the client overrides were counted after the table was written',
  'oauth2.access-token-signing-quantum-vulnerable: HMAC is not quantum-vulnerable':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.access-token-signing-quantum-vulnerable: server-side tokens':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.idtoken-signing-quantum-vulnerable: an OIDC client with RS256':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.idtoken-signing-quantum-vulnerable: an OIDC client with HS256':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.idtoken-signing-quantum-vulnerable: not an OIDC client':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-quantum-vulnerable: an encrypted ID token':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-quantum-vulnerable: encryption that is off':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-quantum-vulnerable: userinfo that is JSON':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-quantum-vulnerable: encrypted introspection':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-quantum-vulnerable: another algorithm':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-rsa1-5: an encrypted ID token':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-rsa1-5: encryption that is off':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-rsa1-5: userinfo that is JSON':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-rsa1-5: encrypted introspection':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.encryption-rsa1-5: another algorithm':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.jwks-uri-not-https: keys over http':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.jwks-uri-not-https: an upper-case scheme':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.jwks-uri-not-https: keys over https':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'oauth2.client.jwks-uri-not-https: keys not loaded from an address':
    'the post-quantum checks of OAuth 2.0 came after the table was written',
  'idm.access-policy-wildcard: the default rule of every authenticated user':
    'the check of the access rules of Identity Management came after the table was written',
  'idm.access-policy-wildcard: the default rule of the provisioning role':
    'the check of the access rules of Identity Management came after the table was written',
  'idm.access-policy-wildcard: narrowed to managed objects':
    'the check of the access rules of Identity Management came after the table was written',
  'idm.access-policy-wildcard: the rule of the administrator':
    'the check of the access rules of Identity Management came after the table was written',
  'idm.access-policy-wildcard: read only':
    'the check of the access rules of Identity Management came after the table was written',
  'env.certificate-expired: a certificate in use':
    'the checks of the certificates of a Cloud Environment came after the table was written',
  'env.certificate-expired: one that is not in use':
    'the checks of the certificates of a Cloud Environment came after the table was written',
  'env.certificate-expired: another bucket':
    'the checks of the certificates of a Cloud Environment came after the table was written',
  'env.certificate-expiring: a certificate in use':
    'the checks of the certificates of a Cloud Environment came after the table was written',
  'env.certificate-expiring: one that is not in use':
    'the checks of the certificates of a Cloud Environment came after the table was written',
  'env.certificate-expiring: another bucket':
    'the checks of the certificates of a Cloud Environment came after the table was written',
  'oauth2.jwks-signing-key-quantum-vulnerable: an RSA signing key':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-signing-key-quantum-vulnerable: an elliptic-curve signing key':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-signing-key-quantum-vulnerable: a key without a use':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-signing-key-quantum-vulnerable: an encryption key':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-signing-key-quantum-vulnerable: a type that is not quantum-vulnerable':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-encryption-key-quantum-vulnerable: an RSA encryption key':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-encryption-key-quantum-vulnerable: a key without a use':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-encryption-key-quantum-vulnerable: a signing key':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-rsa-key-short: a short RSA key':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-rsa-key-short: a key of 2048 bits':
    'the checks of the published keys came after the table was written',
  'oauth2.jwks-rsa-key-short: an elliptic-curve key':
    'the checks of the published keys came after the table was written',
  'saml.signature-sha1: a SHA-1 signing algorithm':
    'the checks of the SAML entities came after the table was written',
  'saml.signature-sha1: a SHA-1 digest algorithm':
    'the checks of the SAML entities came after the table was written',
  'saml.signature-sha1: SHA-256':
    'the checks of the SAML entities came after the table was written',
  'saml.signature-sha1: no algorithm named':
    'the checks of the SAML entities came after the table was written',
  'saml.signing-quantum-vulnerable: an RSA signing certificate':
    'the checks of the SAML entities came after the table was written',
  'saml.signing-quantum-vulnerable: a DSA signing certificate':
    'the checks of the SAML entities came after the table was written',
  'saml.signing-quantum-vulnerable: no signing certificate':
    'the checks of the SAML entities came after the table was written',
  'saml.encryption-quantum-vulnerable: an RSA encryption certificate':
    'the checks of the SAML entities came after the table was written',
  'saml.encryption-quantum-vulnerable: no encryption certificate':
    'the checks of the SAML entities came after the table was written',
  'secrets.signing-mapping-quantum-vulnerable: an RSA signing label':
    'the checks of the secret mappings came after the table was written',
  'secrets.signing-mapping-quantum-vulnerable: a SAML signing label':
    'the checks of the secret mappings came after the table was written',
  'secrets.signing-mapping-quantum-vulnerable: an HMAC signing label':
    'the checks of the secret mappings came after the table was written',
  'secrets.signing-mapping-quantum-vulnerable: an encryption label':
    'the checks of the secret mappings came after the table was written',
  'secrets.signing-mapping-quantum-vulnerable: a label whose key is not known':
    'the checks of the secret mappings came after the table was written',
  'secrets.encryption-mapping-quantum-vulnerable: an RSA decryption label':
    'the checks of the secret mappings came after the table was written',
  'secrets.encryption-mapping-quantum-vulnerable: a symmetric encryption label':
    'the checks of the secret mappings came after the table was written',
  'secrets.encryption-mapping-quantum-vulnerable: a signing label':
    'the checks of the secret mappings came after the table was written',
  'secrets.mapping-secret-missing: the active secret is missing':
    'the check of a mapping to a missing secret came after the table was written',
  'secrets.mapping-secret-missing: an older secret is missing':
    'the check of a mapping to a missing secret came after the table was written',
  'secrets.mapping-secret-missing: every secret exists':
    'the check of a mapping to a missing secret came after the table was written',
  'authn.lockout-ineffective: a count of 0 disables lockout silently':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-ineffective: a window of 0 disables lockout silently':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-ineffective: a positive count and window are clean':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-count-high: count 50 exceeds the policy ceiling':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-count-high: count 10 is at the ceiling, not over it':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-window-short: a 10 minute window is shorter than the policy minimum':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-window-short: a 300 minute window is not short':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-warning-enumeration: a warning count above 0 is a finding':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-warning-enumeration: a warning count of 0 is clean':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-attempts-not-stored: storage off is a finding':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-attempts-not-stored: storage on is clean':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-custom-attribute-orphaned: both set is a finding':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-custom-attribute-orphaned: neither set is clean':
    'the six new account-lockout realm checks came after the table was written',
  'authn.lockout-disabled: lockout off is still a finding with a customized count and window':
    'this inline fixture came after the table was written',
  "authn.lockout-window-short: a window of 0 is authn.lockout-ineffective's finding, not this one":
    'this inline fixture came after the table was written',
  'authn.lockout-ineffective: a negative count is flagged defensively':
    'this inline fixture came after the table was written',
  'journey.lockout-unlock-unconditional: an unconditional unlock reachable with no credential proven first is a finding':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.lockout-unlock-unconditional: an unlock that rests on a node the table cannot classify is a doubt, never a critical finding':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.lockout-unlock-unconditional: an unlock that only runs after the credential gate is clean':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.lockout-unlock-unconditional: a fragment that is inner tree only is not reported by this check':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.account-change-ungated: a noSession journey that patches a password it just collected is a finding':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.account-change-ungated: the same shape that issues a session is reported the same way':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.account-change-ungated: a path that rests on a node the table cannot classify is a doubt, never a critical finding':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.account-change-ungated: a patch that only runs after the credential gate is clean':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.account-change-ungated: a fragment that is inner tree only is not reported by this check':
    'the checks of an unconditional account unlock and an ungated account change came after the table was written',
  'journey.lockout-unbounded-guessing: a credential check whose failing outcome loops back with no Retry Limit node anywhere is a finding':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-unbounded-guessing: a loop that closes only through a node the table cannot classify is a doubt, never a critical finding':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-unbounded-guessing: a credential check with no loop at all is clean':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-unbounded-guessing: a disabled journey is not reported':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-unbounded-guessing: a fragment that is inner tree only is not reported by this check':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-unbounded-guessing: a transactional-only journey is not reported: its failures do not count':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-not-enforced: a Retry Limit Decision node whose own outcome never reaches an Account Lockout node is a finding (case: no lock paired at all)':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-not-enforced: a Retry Limit Decision node whose own outcome does reach an Account Lockout node configured to lock is still a finding when the save-to-user setting is off (case: a lock is paired, but not effective in practice)':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-not-enforced: a path that rests on a node the table cannot classify, or whose own outcomes cannot be told apart, is a doubt, never a high finding':
    'the lockout-coverage checks came after the table was written',
  "journey.lockout-not-enforced: the Retry Limit Decision node's own outcome reaches an Account Lockout node configured to lock: clean":
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-not-enforced: a disabled journey is not reported':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-not-enforced: a fragment that is inner tree only is not reported by this check':
    'the lockout-coverage checks came after the table was written',
  'journey.lockout-not-enforced: a transactional-only journey is not reported: its failures do not count':
    'the lockout-coverage checks came after the table was written',
  "journey.account-change-ungated: a path that starts from a Session Data node is not this check's finding: journey.account-change-ungated-session-bound reports it instead, at review":
    'the check of a session-bound account change came after the table was written',
  'journey.account-change-ungated-session-bound: a session-bound path that patches a password it just collected is a review finding':
    'the check of a session-bound account change came after the table was written',
  "journey.account-change-ungated-session-bound: the fully-unauthenticated shape, with no prior session, is not this check's finding: journey.account-change-ungated reports it instead, at critical":
    'the check of a session-bound account change came after the table was written',
  'journey.account-change-ungated-session-bound: a session-bound path that rests on a node the table cannot classify is a doubt, never a finding':
    'the check of a session-bound account change came after the table was written',
  'journey.account-change-ungated-session-bound: a fragment that is inner tree only is not reported by this check':
    'the check of a session-bound account change came after the table was written',
  "authn.default-journey-unprotected: the realm's default journey resolving to an unprotected journey is a finding":
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'authn.default-journey-unprotected: no named journey with either gap is clean':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'authn.default-journey-unprotected: a classic authentication chain named by core.orgConfig is not assessed, never a finding':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'authn.default-journey-unprotected: none of the three settings naming a journey is clean, with nothing to assess':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'oauth2.password-grant-door: a password-grant client behind an unprotected journey is a finding':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'oauth2.password-grant-door: a password-grant client behind a protected journey is clean':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'oauth2.password-grant-door: a client without the password grant is not a finding, whatever journey is behind the grant':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'oauth2.password-grant-door: a classic chain behind the password grant is not assessed, never a finding':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
  'oauth2.password-grant-door: a realm whose password-grant journey cannot be named, as one without an OAuth2 provider, is no finding':
    'the checks of a realm default journey and a password-grant door reusing the lockout-coverage analysis came after the table was written',
};

describe('what names a finding does not depend on its mitigation', () => {
  it('has a digest for every golden case that existed, loses no row, and lists every case that came later', () => {
    const names = goldenCases.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    // no row has gone, and no case that was pinned has gone
    expect(Object.keys(PIN)).toHaveLength(PIN_ROWS);
    expect(Object.keys(PIN).filter((name) => !names.includes(name))).toEqual(
      []
    );
    // a case that came later says why it is not pinned, on one line
    for (const [name, reason] of Object.entries(ADDED_LATER)) {
      expect(Object.hasOwn(PIN, name)).toBe(false);
      expect(names).toContain(name);
      expect(reason).toMatch(/^\S[^\n]*\S$/);
    }
    // every case is in one of the two tables
    expect(
      names.filter(
        (name) => !Object.hasOwn(PIN, name) && !Object.hasOwn(ADDED_LATER, name)
      )
    ).toEqual([]);
    // and every inline fixture of every bundled check is one of the cases
    const fixtures = new Set(
      goldenCases
        .filter((entry) => entry.name.startsWith(`${entry.check.id}: `))
        .map((entry) => entry.name)
    );
    for (const entry of goldenCases)
      for (const fixture of entry.check.tests ?? [])
        expect(fixtures).toContain(`${entry.check.id}: ${fixture.name}`);
  });

  it('gives every pinned case the id, the fingerprint and the identity that it had', async () => {
    const actual: Record<string, string> = {};
    for (const entry of goldenCases)
      if (Object.hasOwn(PIN, entry.name))
        actual[entry.name] = digestOf(await namesOf(entry));
    expect(actual).toEqual(PIN);
  });

  it('is read from a golden test that registers its tests only through describe', () => {
    expect(heldBack).toContain('describe');
    expect(heldBack.filter((name) => name !== 'describe')).toEqual([]);
  });
});

const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
});
const when = new Date('2026-12-08T10:00:00Z');
const scanOptions = {
  state,
  realm: 'alpha',
  versions: { lib: NEWEST_VERSION },
  checks: ['authn.lockout-disabled', 'session.idle-timeout-long'],
  now: when,
  readSource: (source: string) =>
    source === 'authn-settings'
      ? { accountlockout: { loginFailureLockoutMode: false } }
      : { maxIdleTime: 30 },
};

/** The baseline that a scan of `scanOptions` wrote before a finding listed its mitigation as a list of plans, as that scan wrote it. */
const WRITTEN_BY_AN_EARLIER_SCAN = {
  schema: 1,
  environment: {
    host: 'https://example.invalid/am',
    deployment: 'cloud',
    realms: ['/alpha'],
    components: ['am', 'idm'],
  },
  tool: {
    frodoLib: '5.0.0-72',
    catalogue: {
      version: '2026-12-10',
      layers: [
        {
          name: '2026-12-10',
          origin: 'frodo',
          checks: 22,
          declared: 22,
          sha256:
            '9ba961f211a3563ef968fad422bce58d6e132bc013e631dc4066da78fa06c79f',
        },
      ],
    },
  },
  policySha256:
    '1ff5a91f2aa82ebdd217f5b343bf20806878178c258a21c617b3428328c5a04c',
  findings: {
    'SEC-ATH-5A9D4C1D': {
      component: 'am',
      realm: '/alpha',
      check: 'authn.lockout-disabled',
      subject: {
        type: 'authn-settings',
        id: '/alpha',
      },
      risk: 'high',
      fingerprint: 'a0eddf3fb3ee',
      status: 'open',
      firstSeen: '2026-12-08',
      lastSeen: '2026-12-08',
    },
    'SEC-SES-B998955A': {
      component: 'am',
      realm: '/alpha',
      check: 'session.idle-timeout-long',
      subject: {
        type: 'session-service',
        id: '/alpha',
      },
      risk: 'medium',
      fingerprint: 'e4f9e446da47',
      status: 'open',
      firstSeen: '2026-12-08',
      lastSeen: '2026-12-08',
    },
  },
  generatedAt: '2026-12-08T10:00:00.000Z',
} as unknown as SecurityBaseline;

/** The digests of what the two checks read, by the id of the record. */
const WHAT_WAS_READ: Record<string, Record<string, string>> = {
  'SEC-ATH-5A9D4C1D': {
    'accountlockout.loginFailureCount': '74234e98afe7498f',
    'accountlockout.loginFailureLockoutMode': 'fcbcf165908dd18a',
  },
  'SEC-SES-B998955A': { maxIdleTime: '624b60c58c9d8bfb' },
};

/** A baseline without the stamp of the tool: the stamp says which files the catalogue was made of, and moves whenever one of them is edited, which says nothing about how a finding is found again. */
const withoutStamp = (baseline: SecurityBaseline) => {
  const { tool: _tool, ...rest } = baseline;
  return rest;
};

/**
 * The earlier baseline as a scan writes it now: the same records, each with the digests of what its check read, and the
 * metadata of the run: the component Cloud Environment, the profile in force and the digest of the policy, which holds
 * the algorithm lists since profiles came.
 */
const withWhatWasRead = (baseline: SecurityBaseline) => ({
  ...baseline,
  environment: {
    ...(baseline.environment as object),
    components: ['am', 'idm', 'cloud'],
  },
  profile: { id: 'nist', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
  policySha256: expect.not.stringMatching(baseline.policySha256 as string),
  findings: Object.fromEntries(
    Object.entries(baseline.findings).map(([id, record]) => [
      id,
      { ...record, read: WHAT_WAS_READ[id] },
    ])
  ),
});

describe('a baseline that an earlier scan wrote', () => {
  it('is what a scan writes now, without a baseline to read, but for what was read', async () => {
    const first = await scanSecurity(scanOptions);
    expect(withoutStamp(first.nextBaseline)).toEqual(
      withoutStamp(withWhatWasRead(WRITTEN_BY_AN_EARLIER_SCAN))
    );
  });

  it('finds every finding again as known, and is written again with what was read added', async () => {
    const later = await scanSecurity({
      ...scanOptions,
      baseline: WRITTEN_BY_AN_EARLIER_SCAN,
    });
    expect(later.findings.length).toBe(2);
    expect(later.findings.map((finding) => finding.status)).toEqual([
      'known',
      'known',
    ]);
    expect(later.summary.byStatus.known).toBe(2);
    expect(later.summary.byStatus.new).toBe(0);
    expect(later.summary.byStatus.resolved).toBe(0);
    expect(withoutStamp(later.nextBaseline)).toEqual(
      withoutStamp(withWhatWasRead(WRITTEN_BY_AN_EARLIER_SCAN))
    );
  });
});
