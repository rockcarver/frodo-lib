/**
 * Run tests
 *
 *        npm run test:only Evaluate.golden
 *
 * A golden test of what a scan produces. For every inline fixture of every
 * bundled check, and for one custom check of each mitigation operation,
 * it runs the checks and the simulation of their mitigation, turns the whole
 * result into JSON (keys in the order the code makes them, an undefined value
 * named as such) and compares a digest of it with the digest in the table
 * below. The table was written on the code before the mitigation script
 * interpreter left the closure of `runSecurityChecks`; a change that is meant
 * to leave the output of a scan as it is (a refactoring) must leave every
 * digest as it is. A digest changes only when the output of a scan changes on
 * purpose: then say so in the pull request, and never regenerate the table to
 * turn a run green.
 */
import { createHash } from 'node:crypto';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { loadSecurityCatalogue, SECURITY_CAPABILITIES } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import { runSecurityChecks, simulateSecurityMitigation } from './Evaluate';
import type {
  SecurityCheck,
  SecurityPredicate,
  SecurityScriptStep,
  SecuritySourceName,
} from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
  mode: 'author',
});

/** The JSON of a value, with an undefined value named, so that a lost or a new property shows. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item === undefined ? '__undefined__' : item
  );
const digestOf = (value: unknown): string =>
  createHash('sha256').update(canonical(value)).digest('hex').slice(0, 20);

type Case = {
  name: string;
  check: SecurityCheck;
  data: unknown;
  params?: Record<string, unknown>;
};

const cases: Case[] = [];
const bundled = (id: string): SecurityCheck =>
  loaded.checks.find((check) => check.id === id) as SecurityCheck;

// every inline fixture of every bundled check
for (const check of loaded.checks)
  for (const fixture of check.tests ?? [])
    cases.push({
      name: `${check.id}: ${fixture.name}`,
      check,
      data: fixture.data,
      params: fixture.params,
    });

// the two bundled checks that have no inline fixture
for (const [id, name, data] of [
  [
    'authn.demo-key-alias',
    'the demo key alias is a finding',
    { security: { keyAlias: 'test' } },
  ],
  [
    'authn.demo-key-alias',
    'another key alias is clean',
    { security: { keyAlias: 'production' } },
  ],
  [
    'oauth2.client.idtoken-not-encrypted',
    'an openid client without encryption is a finding',
    [
      {
        _id: 'c1',
        coreOAuth2ClientConfig: { scopes: ['openid', 'profile'] },
        signEncOAuth2ClientConfig: { idTokenEncryptionEnabled: false },
      },
    ],
  ],
  [
    'oauth2.client.idtoken-not-encrypted',
    'an encrypting client is clean',
    [
      {
        _id: 'c1',
        coreOAuth2ClientConfig: { scopes: ['openid'] },
        signEncOAuth2ClientConfig: { idTokenEncryptionEnabled: true },
      },
    ],
  ],
] as [string, string, unknown][])
  cases.push({ name: `${id}: ${name}`, check: bundled(id), data });

// values that the report cuts and masks: a long list, a long text, user info
const userInfoUrl = ['https://user:', 'canary-pw', '@host.example.com/cb'].join(
  ''
);
const longList = Array.from({ length: 1500 }, (_, index) => `grant-${index}`);
const longText = `${userInfoUrl}/${'x'.repeat(5000)}`;
const sharedPrefix = 'c'.repeat(4200);
cases.push(
  {
    name: 'oauth2.client.password-grant: 1500 grant types and a 5000 character entry',
    check: bundled('oauth2.client.password-grant'),
    data: [
      {
        _id: 'big',
        advancedOAuth2ClientConfig: {
          grantTypes: ['password', ...longList, longText],
        },
      },
    ],
  },
  {
    name: 'oauth2.client.implicit-grant: two clients whose ids differ beyond the cut',
    check: bundled('oauth2.client.implicit-grant'),
    data: [
      {
        _id: `${sharedPrefix}-one`,
        advancedOAuth2ClientConfig: { grantTypes: ['implicit', 'one'] },
      },
      {
        _id: `${sharedPrefix}-two`,
        advancedOAuth2ClientConfig: { grantTypes: ['implicit', 'two'] },
      },
    ],
  },
  {
    name: 'oauth2.client.insecure-redirect: user info in an address',
    check: bundled('oauth2.client.insecure-redirect'),
    data: [
      {
        _id: `${userInfoUrl}-client`,
        coreOAuth2ClientConfig: {
          redirectionUris: [userInfoUrl.replace('https:', 'http:')],
        },
      },
    ],
  }
);

// one custom check for each mitigation operation
const probe = (
  read: SecuritySourceName,
  script: SecurityScriptStep[],
  over: Partial<SecurityCheck> = {}
): SecurityCheck =>
  ({
    id: 'xx.probe',
    family: 'XPR',
    title: 'probe {element._id}',
    name: 'probe',
    risk: 'medium',
    applies: { deployments: ['cloud'] },
    read,
    evidence: ['coreOAuth2ClientConfig.redirectionUris'],
    subject: { type: 'oauth2-client', id: '{element._id}' },
    evaluate: {
      type: 'each',
      where: {
        path: 'coreOAuth2ClientConfig.redirectionUris',
        op: 'present',
      },
    },
    mitigation: {
      strategy: 'guarded',
      summary: 'probe',
      manual: { console: 'Probe' },
      reversible: true,
      preconditions: [],
      script,
      params: { p: { type: 'string', default: 'default' } },
    },
    requires: { lib: SECURITY_CAPABILITIES.baseline },
    ...over,
  }) as SecurityCheck;
const clientProbe = (
  script: SecurityScriptStep[],
  where: SecurityPredicate = {
    path: 'coreOAuth2ClientConfig.redirectionUris',
    op: 'present',
  }
) => probe('oauth2-clients', script, { evaluate: { type: 'each', where } });
const policyProbe = (
  script: SecurityScriptStep[],
  evaluate: SecurityCheck['evaluate']
) =>
  probe('password-policy', script, {
    subject: { type: 'password-policy', id: '{realm}_user' },
    evidence: [{ name: 'validators', list: 'validator', path: 'type' }],
    evaluate,
  });
const lacksNever: SecurityCheck['evaluate'] = {
  type: 'lacks',
  from: 'validator',
  where: { path: 'type', op: 'eq', value: 'never' },
};
const clients = [
  {
    _id: 'c1',
    coreOAuth2ClientConfig: {
      redirectionUris: ['http://a/cb', 'https://k', 'legacy-1', 'legacy-2'],
    },
  },
  {
    _id: 'c2',
    coreOAuth2ClientConfig: { redirectionUris: [userInfoUrl, 'legacy-3'] },
  },
];
const validators = {
  validator: [
    { type: 'length-based', enabled: true, minPasswordLength: 8 },
    { type: 'dictionary', enabled: false },
    { type: longText, enabled: true, minPasswordLength: 9 },
  ],
};
const hostile = { p: `${userInfoUrl}${'y'.repeat(5000)}` };
const uris = 'coreOAuth2ClientConfig.redirectionUris';
const containsAny = (path: string, value: unknown[]): SecurityPredicate => ({
  path,
  op: 'containsAny',
  value,
});
cases.push(
  {
    name: 'probe set: a list that holds a template',
    check: clientProbe(
      [{ op: 'set', path: uris, to: ['https://a/cb', '${param.p}'] }],
      containsAny(uris, ['http://a/cb'])
    ),
    data: clients,
    params: hostile,
  },
  {
    name: 'probe set: a literal of 1400 items',
    check: clientProbe(
      [{ op: 'set', path: uris, to: longList.slice(0, 1400) }],
      containsAny(uris, ['http://a/cb'])
    ),
    data: clients,
  },
  {
    name: 'probe set: a step that does not clear the finding',
    check: clientProbe([{ op: 'set', path: uris, to: ['http://a/cb'] }]),
    data: clients,
  },
  {
    name: 'probe remove-values: the values of a list',
    check: clientProbe(
      [
        {
          op: 'remove-values',
          path: uris,
          values: ['https://k', 'legacy-3'],
        },
      ],
      containsAny(uris, ['https://k', 'legacy-3'])
    ),
    data: clients,
  },
  {
    name: 'probe remove-values: matching an expression',
    check: clientProbe(
      [
        { op: 'remove-values', path: uris, matching: '^legacy-' },
        {
          op: 'assert',
          that: {
            not: { path: uris, op: 'anyMatches', value: '^legacy-' },
          },
        },
      ],
      { path: uris, op: 'anyMatches', value: '^legacy-' }
    ),
    data: clients,
  },
  {
    name: 'probe remove-values: a list of 1500 items and a text of 5000 characters',
    check: clientProbe(
      [{ op: 'remove-values', path: uris, values: ['grant-3'] }],
      containsAny(uris, ['grant-3'])
    ),
    data: [
      {
        _id: 'big',
        coreOAuth2ClientConfig: { redirectionUris: [...longList, longText] },
      },
    ],
  },
  {
    name: 'probe add-element: a value that holds a template',
    check: policyProbe(
      [
        {
          op: 'add-element',
          to: 'validator',
          value: {
            type: 'added',
            enabled: true,
            label: '${param.p}',
            nested: { a: 1, b: ['x'] },
          },
        },
      ],
      {
        type: 'lacks',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'added' },
      }
    ),
    data: validators,
    params: hostile,
  },
  {
    name: 'probe when: a step that is left out',
    check: clientProbe(
      [
        {
          op: 'set',
          path: uris,
          to: ['skipped'],
          when: { path: 'coreOAuth2ClientConfig.nothing', op: 'present' },
        },
        {
          op: 'set',
          path: uris,
          to: ['kept'],
          when: { path: uris, op: 'present' },
        },
      ],
      containsAny(uris, ['http://a/cb', 'legacy-3'])
    ),
    data: clients,
  },
  {
    name: 'probe set-in-element: an element chosen by a predicate',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'enabled', op: 'eq', value: true },
          path: 'minPasswordLength',
          to: 12,
        },
      ],
      {
        type: 'lacks',
        from: 'validator',
        where: { path: 'minPasswordLength', op: 'gt', value: 11 },
      }
    ),
    data: validators,
  },
  {
    name: 'probe set-in-element: a hostile value and a long type',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'type', op: 'eq', value: longText },
          path: 'minPasswordLength',
          to: '${param.p}',
        },
      ],
      lacksNever
    ),
    data: validators,
    params: hostile,
  },
  {
    name: 'probe foreach: one step for each item that a where keeps',
    check: policyProbe(
      [
        {
          op: 'foreach',
          in: 'validator',
          as: 'v',
          where: { path: 'enabled', op: 'eq', value: true },
          do: [
            {
              op: 'add-element',
              to: 'validator',
              value: {
                type: 'copy',
                label: 'copy of ${v.type}',
                length: '${v.minPasswordLength}',
                nested: { token: 'x' },
              },
            },
          ],
        },
      ],
      {
        type: 'lacks',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'copy' },
      }
    ),
    data: validators,
  },
  {
    name: 'probe foreach: a step that turns the list into a scalar',
    check: policyProbe(
      [
        {
          op: 'foreach',
          in: 'validator',
          as: 'v',
          do: [
            { op: 'set', path: 'validator', to: '${v.minPasswordLength}' },
            { op: 'add-element', to: 'validator', value: { type: 'again' } },
          ],
        },
      ],
      lacksNever
    ),
    data: validators,
  },
  {
    name: 'probe select: the element that the evaluation selects',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'type', op: 'eq', value: 'length-based' },
          path: 'minPasswordLength',
          to: 12,
        },
        { op: 'assert', that: { path: 'validator', op: 'present' } },
      ],
      {
        type: 'select',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'length-based' },
        then: { path: 'minPasswordLength', op: 'lt', value: 12 },
      }
    ),
    data: validators,
  },
  {
    name: 'probe manual: no script and a parameter',
    check: probe('oauth2-clients', [], {
      mitigation: {
        strategy: 'manual',
        summary: 'by hand',
        manual: { console: 'Probe', docs: ['am:probe'] },
        reversible: true,
        preconditions: [],
      },
    }),
    data: clients,
  }
);

let deepList: unknown = 'bottom';
for (let level = 0; level < 20; level++) deepList = [deepList];
const longLiteral = Array.from({ length: 1200 }, (_, index) => index);
cases.push(
  {
    name: 'probe add-element: a literal of 1200 items and 20 levels',
    check: policyProbe(
      [
        {
          op: 'add-element',
          to: 'validator',
          value: {
            type: 'added',
            items: longLiteral,
            nested: deepList,
            link: userInfoUrl,
          },
        },
      ],
      {
        type: 'lacks',
        from: 'validator',
        where: { path: 'type', op: 'eq', value: 'added' },
      }
    ),
    data: validators,
  },
  {
    name: 'probe set-in-element: a literal of 1200 items',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'enabled', op: 'eq', value: true },
          path: 'minPasswordLength',
          to: longLiteral,
        },
      ],
      lacksNever
    ),
    data: validators,
  },
  {
    name: 'probe set: a literal of 20 levels',
    check: clientProbe(
      [{ op: 'set', path: uris, to: deepList }],
      containsAny(uris, ['http://a/cb'])
    ),
    data: clients,
  },
  {
    name: 'probe remove-values: items that are lists and objects',
    check: clientProbe(
      [{ op: 'remove-values', path: uris, values: ['legacy-1'] }],
      containsAny(uris, ['legacy-1'])
    ),
    data: [
      {
        _id: 'c1',
        coreOAuth2ClientConfig: {
          redirectionUris: [
            'legacy-1',
            deepList,
            { a: userInfoUrl },
            [userInfoUrl],
          ],
        },
      },
    ],
  }
);

// the label of the element that a set-in-element step changes (the type, else the id),
// and a number parameter on each of its bounds
const labelled = (list: unknown[]) => ({ validator: list });
const minLengthParam = (minLength: number) => ({ minLength });
cases.push(
  {
    name: 'probe set-in-element: an element that has a type and an id',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'enabled', op: 'eq', value: true },
          path: 'minPasswordLength',
          to: 12,
        },
      ],
      lacksNever
    ),
    data: labelled([
      {
        _id: 'v-id',
        type: 'length-based',
        enabled: true,
        minPasswordLength: 8,
      },
    ]),
  },
  {
    name: 'probe set-in-element: an element that has an id and no type',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'enabled', op: 'eq', value: true },
          path: 'minPasswordLength',
          to: 12,
        },
      ],
      lacksNever
    ),
    data: labelled([{ _id: 'v-id', enabled: true, minPasswordLength: 8 }]),
  },
  {
    name: 'probe set-in-element: an element that has neither a type nor an id',
    check: policyProbe(
      [
        {
          op: 'set-in-element',
          from: 'validator',
          where: { path: 'enabled', op: 'eq', value: true },
          path: 'minPasswordLength',
          to: 12,
        },
      ],
      lacksNever
    ),
    data: labelled([{ enabled: true, minPasswordLength: 8 }]),
  },
  {
    name: 'password.min-length: a parameter on its maximum',
    check: bundled('password.min-length'),
    data: labelled([]),
    params: minLengthParam(128),
  },
  {
    name: 'password.min-length: a parameter on its minimum',
    check: bundled('password.min-length'),
    data: labelled([]),
    params: minLengthParam(8),
  }
);

/** The digest of what a scan and the simulation of its mitigation answer for one case. */
const outcomeOf = async ({ check, data, params }: Case) => {
  const checkParams = { [check.id]: params ?? {} };
  const deployment = check.applies.deployments[0];
  const result = await runSecurityChecks({
    checks: [check],
    policy,
    deployment,
    realm: 'alpha',
    readSource: () => structuredClone(data),
    params: checkParams,
  });
  const simulations =
    check.mitigation.strategy === 'manual'
      ? []
      : await Promise.all(
          result.findings.map((finding) =>
            simulateSecurityMitigation({
              check,
              finding,
              data,
              policy,
              deployment,
              params: checkParams,
            }).catch((error: unknown) => ({ thrown: String(error) }))
          )
        );
  return { result, simulations };
};

/**
 * The digest of every case. Written on the code before the interpreter left
 * the closure of `runSecurityChecks`; see the header of this file.
 */
const GOLDEN: Record<string, string> = {
  'authn.lockout-disabled: lockout off is a finding': 'd06104823c2ae3e8c6d9',
  'authn.lockout-disabled: lockout on is clean': '34cfc59c83ff102444db',
  'authn.tree-cookie-not-httponly: journey cookie readable by scripts':
    '6c44def890c147af211e',
  'authn.tree-cookie-not-httponly: HttpOnly set is clean':
    '64113690d1e65a5d4dad',
  'session.idle-timeout-long: 30 minutes exceeds the 15 minute default':
    'cf3b5014ebe49e1bcb44',
  'session.idle-timeout-long: 15 minutes is clean': '6752c2fdabe7204198d8',
  'session.max-time-long: 8 hours exceeds the default': '8db02f752f9358bf0719',
  'session.max-time-long: 2 hours is clean': '881b6802f9edbdd98e60',
  'oauth2.pkce-not-enforced: PKCE off (string value as exported)':
    'b3915dd325fec22fb8e2',
  'oauth2.pkce-not-enforced: PKCE enforced': '80db95e3b9e929df5936',
  'oauth2.client.insecure-redirect: http redirect is a finding':
    '56438a1d4d2e0b0ae8b0',
  'oauth2.client.insecure-redirect: https redirect is clean':
    '890afbc0a41b1294553b',
  'oauth2.client.insecure-redirect: an upper-case scheme is a finding':
    '094dad5d8a46eac43eac',
  'oauth2.client.insecure-redirect: a mixed-case scheme is a finding':
    '50d24920b96e9604c21a',
  'oauth2.client.insecure-redirect: a scheme after white space is a finding':
    'c5f76d068f3f279bc780',
  'oauth2.client.insecure-redirect: a wildcard host is a finding':
    '48d856000889be53971d',
  'oauth2.client.implicit-grant: implicit is removed, others kept':
    'a86b766770b8fb2b66ca',
  'oauth2.client.implicit-grant: code flow only is clean':
    '395d938ab04640879141',
  'oauth2.client.password-grant: password grant is a finding':
    '4073c6f65fef099d2e17',
  'oauth2.client.password-grant: implicit only is clean for this check':
    '15bc83a4b781999f0a0e',
  'password.min-length: 8 is raised to the policy default':
    '14a08fe045264e0bb745',
  'password.min-length: operator picks 14': '7a2ee1fcefaa42b77ac2',
  'password.min-length: 16 is clean': '78105ac6299a72e0133e',
  'password.min-length: a disabled validator with 20 enforces nothing':
    '77d2fef9f6c16c7cccad',
  'password.min-length: a disabled weak and an enabled strong validator is clean':
    '78105ac6299a72e0133e',
  'password.min-length: no length validator': '559aff599265ec8b8469',
  'password.min-length: an empty validator list': '22575d011e47eca70bc3',
  'password.min-length: no validator list': '883a8c6973986b32aac6',
  'password.min-length: a weak enabled validator beside a strong disabled one':
    '7b5a564bf0f23d8fb9c7',
  'password.no-repeated-characters: policy lacks the validator':
    'a8fc3cff0837ea5f6707',
  'password.no-repeated-characters: policy has it': '43cdb99c5142dc7c655c',
  'password.no-repeated-characters: the validator is switched off':
    '9e32e790440a8078a863',
  'password.no-repeated-characters: an empty validator list':
    'e8c6e42cd74fde0e076b',
  'password.no-repeated-characters: no validator list': '34bb1df75e383bd870f8',
  'password.no-dictionary: policy lacks the validator': '15c8a848ee06f170c829',
  'password.no-dictionary: policy has it': '62f9be819d69312d0019',
  'password.no-dictionary: the validator is switched off':
    '9ef0087d458972424492',
  'password.no-dictionary: an empty validator list': '2b152e84cc55fe8e768f',
  'password.no-dictionary: no validator list': 'fbf6130ea3fa41ccc11a',
  'journey.gate-outcome-reaches-success: a deny outcome that leads to Success is a finding':
    '151254b8b43f53cd3a60',
  'journey.gate-outcome-reaches-success: a gate wired correctly is clean':
    '2b892bf9f50744f38f66',
  'journey.session-not-gated: the incident path is a finding':
    'ca319d406152c67622f0',
  'journey.session-not-gated: a journey that is used as an inner journey is still a finding':
    '1d980220f54c516743cc',
  'journey.session-not-gated: a gated journey is clean': '8ef1805ae528eb1e91ef',
  'journey.session-not-gated: a path past an opaque node is not definite':
    '8ef1805ae528eb1e91ef',
  'journey.session-not-gated-no-subject: a path with no identity source and no caller is a finding':
    'a6d52b39b4f541e3a921',
  'journey.session-not-gated-no-subject: a gated journey is clean':
    '19a031940788e50f37b8',
  'journey.inner-journey-directly-callable: an ungated fragment that another journey evaluates is a finding':
    'dd227dac27c9d8032845',
  'journey.inner-journey-directly-callable: a fragment that is already inner only is clean':
    '280b0007c655e226e861',
  'journey.inner-journey-directly-callable: a gated journey that others evaluate is clean':
    '280b0007c655e226e861',
  'journey.open-registration-session: a path that creates an account and issues a session is a finding':
    'ca7167c032c380af4f18',
  'journey.open-registration-session: a gated registration is clean':
    '019e4e42cce6b133b5f0',
  'journey.open-registration-session: a registration that waits for a verified mailbox is gated, so it is clean':
    '019e4e42cce6b133b5f0',
  'journey.session-bound-ungated: an ungated path from Get Session Data is a finding':
    'd6b8b37e096c2c0e481e',
  'journey.session-bound-ungated: a gated journey is clean':
    '5e71701796ee4dec17be',
  'journey.gate-condition-reaches-success: an expired outcome that leads to Success is a finding':
    'db5067d051de7ed6657f',
  'journey.gate-condition-reaches-success: a gated journey is clean':
    '9e66deed3c3b5085a923',
  'journey.session-gate-unverifiable: a path past an unknown node is a finding':
    '22fd07e9e4ff9f4cd3ed',
  'journey.session-gate-unverifiable: a gated journey is clean':
    '3c850717fc144b9f2ad2',
  'journey.custom-gate-undeclared: a decision-shaped unknown node is a finding':
    '85a94948b2b11423fc88',
  'journey.custom-gate-undeclared: a gated journey is clean':
    '69267df616ef284ac701',
  'authn.demo-key-alias: the demo key alias is a finding':
    '985264963eaf57dd793a',
  'authn.demo-key-alias: another key alias is clean': 'fcb2c59ecde0357a1127',
  'oauth2.client.idtoken-not-encrypted: an openid client without encryption is a finding':
    '8bfab745dbaf66eed8fb',
  'oauth2.client.idtoken-not-encrypted: an encrypting client is clean':
    'ab8db50523778cdb99bf',
  'oauth2.client.password-grant: 1500 grant types and a 5000 character entry':
    '9d843b880d5c9ed5aaf2',
  'oauth2.client.implicit-grant: two clients whose ids differ beyond the cut':
    '466464fab60e7ec761c9',
  'oauth2.client.insecure-redirect: user info in an address':
    'c68d6ff0e39ca4706275',
  'probe set: a list that holds a template': 'ebac4a2e5acea504eacc',
  'probe set: a literal of 1400 items': '5819edeb9fd5716e235e',
  'probe set: a step that does not clear the finding': 'f71562e78851a1f62ce0',
  'probe remove-values: the values of a list': 'd7d3a3725d6a87d35937',
  'probe remove-values: matching an expression': '6c7037dd5b57376a9557',
  'probe remove-values: a list of 1500 items and a text of 5000 characters':
    '9ac59165a3a8ccf5f11e',
  'probe add-element: a value that holds a template': '61bfd02d5297ff7a98f1',
  'probe when: a step that is left out': 'cc88a5d81a0fe6230c08',
  'probe set-in-element: an element chosen by a predicate':
    'debde617169a8de94e53',
  'probe set-in-element: a hostile value and a long type':
    'b4e1f95d816deea3fa63',
  'probe foreach: one step for each item that a where keeps':
    '20ad9fb3cd37dda4c7b3',
  'probe foreach: a step that turns the list into a scalar':
    '10b79d533c5378dff153',
  'probe select: the element that the evaluation selects':
    '56a0ea433c6fb45b4625',
  'probe manual: no script and a parameter': 'd1d8f61e8d02d0a7aa4a',
  'probe add-element: a literal of 1200 items and 20 levels':
    '861448bee462ea1a47b2',
  'probe set-in-element: a literal of 1200 items': 'cc5965621b9c7da9ac3e',
  'probe set: a literal of 20 levels': '15d69bbe588af8fd9a9b',
  'probe remove-values: items that are lists and objects':
    '8ca4b1f0dd0123889935',
  'probe set-in-element: an element that has a type and an id':
    'd724218141b3e38475fa',
  'probe set-in-element: an element that has an id and no type':
    '74fc1e28f84d28576dcf',
  'probe set-in-element: an element that has neither a type nor an id':
    'c3c0b1bd331586d35827',
  'password.min-length: a parameter on its maximum': 'b76acbdf1534d682282b',
  'password.min-length: a parameter on its minimum': 'a75ac56cdf4ad2508b66',
};

describe('what a scan produces does not change', () => {
  it('has a digest for every case and no digest for a case that is gone', () => {
    const names = cases.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    expect(Object.keys(GOLDEN).sort()).toEqual([...names].sort());
  });

  it('covers every bundled check', () => {
    const covered = new Set(cases.map((entry) => entry.check.id));
    for (const check of loaded.checks) expect(covered).toContain(check.id);
  });

  it.each(cases.map((entry) => [entry.name, entry] as [string, Case]))(
    '%s',
    async (name, entry) => {
      expect(digestOf(await outcomeOf(entry))).toBe(GOLDEN[name]);
    }
  );
});
