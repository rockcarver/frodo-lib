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
 * turn a run green. The table changed once on purpose, when the component of
 * the source became part of every finding id and a finding began to carry it:
 * a case that has no finding kept its digest, every other case has a new one.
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

/** The cases, for the pin of `Evaluate.pin.unit.test.ts`, which is about the names of the findings and reads the same corpus. */
export const goldenCases = cases;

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
  'authn.lockout-disabled: lockout off is a finding': 'b3db0159943afa09f299',
  'authn.lockout-disabled: lockout on is clean': '34cfc59c83ff102444db',
  'authn.tree-cookie-not-httponly: journey cookie readable by scripts':
    '2716663451251cc89dfb',
  'authn.tree-cookie-not-httponly: HttpOnly set is clean':
    '64113690d1e65a5d4dad',
  'session.idle-timeout-long: 30 minutes exceeds the 15 minute default':
    '3ce6c78b8f3679a089eb',
  'session.idle-timeout-long: 15 minutes is clean': '6752c2fdabe7204198d8',
  'session.max-time-long: 8 hours exceeds the default': '90e59be0861e4b84705f',
  'session.max-time-long: 2 hours is clean': '881b6802f9edbdd98e60',
  'oauth2.pkce-not-enforced: PKCE off (string value as exported)':
    '481de964918b7b0a7bf5',
  'oauth2.pkce-not-enforced: PKCE enforced': '80db95e3b9e929df5936',
  'oauth2.client.insecure-redirect: http redirect is a finding':
    '2e9e43fe46572742d993',
  'oauth2.client.insecure-redirect: https redirect is clean':
    '890afbc0a41b1294553b',
  'oauth2.client.insecure-redirect: an upper-case scheme is a finding':
    '5909dba6e57f0581144b',
  'oauth2.client.insecure-redirect: a mixed-case scheme is a finding':
    'a66ca5e4ffc64be3574a',
  'oauth2.client.insecure-redirect: a scheme after white space is a finding':
    '88d4de50c1ff716f5471',
  'oauth2.client.insecure-redirect: a wildcard host is a finding':
    'fdc66a0d2c09c618e5ee',
  'oauth2.client.implicit-grant: implicit is removed, others kept':
    '69577eb32e9c29b62e5c',
  'oauth2.client.implicit-grant: code flow only is clean':
    '395d938ab04640879141',
  'oauth2.client.password-grant: password grant is a finding':
    '5d3ade297d8f25238479',
  'oauth2.client.password-grant: implicit only is clean for this check':
    '15bc83a4b781999f0a0e',
  'password.min-length: 8 is raised to the policy default':
    'a8d13cb431107878878b',
  'password.min-length: operator picks 14': '63ba435979bd524bee8e',
  'password.min-length: 16 is clean': '78105ac6299a72e0133e',
  'password.min-length: a disabled validator with 20 enforces nothing':
    'a4056b271a66cf23f74f',
  'password.min-length: a disabled weak and an enabled strong validator is clean':
    '78105ac6299a72e0133e',
  'password.min-length: no length validator': 'b6b1af36f4b9d0f587c2',
  'password.min-length: an empty validator list': '1fd7bfe21021efcc5a77',
  'password.min-length: no validator list': '71f72e35381d1eeb79b0',
  'password.min-length: a weak enabled validator beside a strong disabled one':
    '2ddeeb54017da020fe38',
  'password.no-repeated-characters: policy lacks the validator':
    'a27f341304a3ca8db877',
  'password.no-repeated-characters: policy has it': '43cdb99c5142dc7c655c',
  'password.no-repeated-characters: the validator is switched off':
    '19cef5f8c4d959cc2cc5',
  'password.no-repeated-characters: an empty validator list':
    '73babbb40a511619aa14',
  'password.no-repeated-characters: no validator list': 'f6dff81b076394512bf4',
  'password.no-dictionary: policy lacks the validator': '573d5df64d7c3fc239da',
  'password.no-dictionary: policy has it': '62f9be819d69312d0019',
  'password.no-dictionary: the validator is switched off':
    '20edb41f6a25f425cc60',
  'password.no-dictionary: an empty validator list': '1d9be55e4f4a207640b7',
  'password.no-dictionary: no validator list': '2d1e4bd6803abbca0ad2',
  'journey.gate-outcome-reaches-success: a deny outcome that leads to Success is a finding':
    '128534b8e4333277e13d',
  'journey.gate-outcome-reaches-success: a gate wired correctly is clean':
    '2b892bf9f50744f38f66',
  'journey.session-not-gated: the incident path is a finding':
    '5c7d97ad0ed2d363bd3d',
  'journey.session-not-gated: a journey that is used as an inner journey is still a finding':
    'c5abe3b6eca5d7f94b24',
  'journey.session-not-gated: a gated journey is clean': '8ef1805ae528eb1e91ef',
  'journey.session-not-gated: a path past an opaque node is not definite':
    '8ef1805ae528eb1e91ef',
  'journey.session-not-gated-no-subject: a path with no identity source and no caller is a finding':
    'cc67c9e1c59fdd97a75f',
  'journey.session-not-gated-no-subject: a gated journey is clean':
    '19a031940788e50f37b8',
  'journey.inner-journey-directly-callable: an ungated fragment that another journey evaluates is a finding':
    'ba0ec88ea4dca01f2282',
  'journey.inner-journey-directly-callable: a fragment that is already inner only is clean':
    '280b0007c655e226e861',
  'journey.inner-journey-directly-callable: a gated journey that others evaluate is clean':
    '280b0007c655e226e861',
  'journey.open-registration-session: a path that creates an account and issues a session is a finding':
    '0b3b7065f104d83723bb',
  'journey.open-registration-session: a gated registration is clean':
    '019e4e42cce6b133b5f0',
  'journey.open-registration-session: a registration that waits for a verified mailbox is gated, so it is clean':
    '019e4e42cce6b133b5f0',
  'journey.session-bound-ungated: an ungated path from Get Session Data is a finding':
    '2bdf00e752246b2ddaca',
  'journey.session-bound-ungated: a gated journey is clean':
    '5e71701796ee4dec17be',
  'journey.gate-condition-reaches-success: an expired outcome that leads to Success is a finding':
    'fcde10d4ed2dd844f38b',
  'journey.gate-condition-reaches-success: a gated journey is clean':
    '9e66deed3c3b5085a923',
  'journey.session-gate-unverifiable: a path past an unknown node is a finding':
    '155edfbd868b2dfb81d0',
  'journey.session-gate-unverifiable: a gated journey is clean':
    '3c850717fc144b9f2ad2',
  'journey.custom-gate-undeclared: a decision-shaped unknown node is a finding':
    '408b65e9483b1a48db0e',
  'journey.custom-gate-undeclared: a gated journey is clean':
    '69267df616ef284ac701',
  'authn.demo-key-alias: the demo key alias is a finding':
    '7ac5c6f3e6e851b103e7',
  'authn.demo-key-alias: another key alias is clean': 'fcb2c59ecde0357a1127',
  'oauth2.client.idtoken-not-encrypted: an openid client without encryption is a finding':
    '5adbe01e23980431f44c',
  'oauth2.client.idtoken-not-encrypted: an encrypting client is clean':
    'ab8db50523778cdb99bf',
  'oauth2.client.password-grant: 1500 grant types and a 5000 character entry':
    '7fb3efca5f9b65ce6e03',
  'oauth2.client.implicit-grant: two clients whose ids differ beyond the cut':
    '3abb4659f5b830d09e52',
  'oauth2.client.insecure-redirect: user info in an address':
    '1e5dbc5bc1779953a59e',
  'probe set: a list that holds a template': 'fa7224693aef49808df4',
  'probe set: a literal of 1400 items': '8638f3eacffbaf0d038f',
  'probe set: a step that does not clear the finding': '286f050c8c6a3733b7ed',
  'probe remove-values: the values of a list': 'b9ade3e95f7265045139',
  'probe remove-values: matching an expression': 'b53d27d3f9881340ac98',
  'probe remove-values: a list of 1500 items and a text of 5000 characters':
    'd4dc03e1852e8b09a7f7',
  'probe add-element: a value that holds a template': '15445a32339307aaec97',
  'probe when: a step that is left out': '63bef2711beb7e3ffe8c',
  'probe set-in-element: an element chosen by a predicate':
    '002a6a9b90f12c64fd3e',
  'probe set-in-element: a hostile value and a long type':
    '83195477d2a9a9d8d925',
  'probe foreach: one step for each item that a where keeps':
    'c67af345f09876894f78',
  'probe foreach: a step that turns the list into a scalar':
    'f176051f4e84697ef6ac',
  'probe select: the element that the evaluation selects':
    '4dbd32a7a33e91a8bbef',
  'probe manual: no script and a parameter': '11be1edd62cdef53f588',
  'probe add-element: a literal of 1200 items and 20 levels':
    '488749139579fdd801e2',
  'probe set-in-element: a literal of 1200 items': '4329acbaa942e3bb8507',
  'probe set: a literal of 20 levels': '9ff5bdf9a35ab015c0b4',
  'probe remove-values: items that are lists and objects':
    'b473907e57f9243d043f',
  'probe set-in-element: an element that has a type and an id':
    'c7afeadceb37c65bf672',
  'probe set-in-element: an element that has an id and no type':
    '644cf9c6b6f0250c2e4b',
  'probe set-in-element: an element that has neither a type nor an id':
    'e8462319e31098f4fc94',
  'password.min-length: a parameter on its maximum': 'bf220b2986a6237b056f',
  'password.min-length: a parameter on its minimum': '2e5ab50d8b00e3b0da09',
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
