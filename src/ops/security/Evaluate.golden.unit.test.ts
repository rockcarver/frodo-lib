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
 * It changed a second time on purpose, when the `mitigation` of a finding
 * became a list of plans that each name their level: the same cases moved, and
 * `Evaluate.pin.unit.test.ts` shows that no id, fingerprint or identity did.
 * It changed a third time on purpose, when the console route of thirteen
 * bundled checks became one breadcrumb: the 21 cases that have a finding of
 * those checks moved, because the plan of a finding copies the route (three of
 * them also because the summary of two checks was reworded), and the pin test
 * again shows that no id, fingerprint or identity did. It changed a fourth time
 * on purpose, when the bundled checks stopped giving console routes: each
 * summary now names the setting and each mitigation lists documentation, so the
 * cases that have a finding of a bundled check moved (a finding copies the
 * summary, the manual routes and the documentation of its check), and the pin
 * test again shows that no id, fingerprint or identity did. It changed a fifth
 * time on purpose, when three journey checks gained levels: the four cases of
 * those checks that have a finding moved, a case with a journey that another
 * journey calls was added for one of them, and the pin test again shows that no
 * id, fingerprint or identity did. It changed a sixth time on purpose, when
 * levels 1 and 3 of those checks came to say what was seen on a tenant: the
 * same five cases moved, and the pin test again shows that no id, fingerprint
 * or identity did. It changed a seventh time on purpose, when the strategy
 * `guarded` was named `assisted`: the cases that have a finding with such a
 * plan moved, and the table of before held for every case with the old word
 * put back (one of them also for the word "cautious" in the reason of its
 * risk).
 *
 * The digests of the lockout, PKCE and access token signature cases moved when
 * those checks were put on the list of writes: their confirmations, summaries
 * and scripts changed, and no finding id or fingerprint did.
 *
 * It changed once more on purpose, when level 2 (no session) of the journey
 * checks was put on the list of writes: the level became assisted and its
 * confirmation says what was seen, and the same five cases moved. The table
 * grew an eighth time, never on purpose to turn a run green, when the
 * eleventh journey check of a password gate with no anti-automation signal
 * was added: its seven fixtures are new cases, and no other case moved. It
 * changed a ninth time on purpose, when that check's `explanation` was
 * reworded to stop overstating what the analysis actually established (that
 * Success is reached only through the password gate; that no signal node is
 * anywhere in the graph, even where a node could not be read): the two cases
 * of that check that have a finding moved, because a finding copies
 * `explanation`, and no other case did. It changed a tenth time on purpose,
 * when a session-bound account change became its own check,
 * `journey.account-change-ungated-session-bound`, at `review` rather than
 * `critical`: the two cases of `journey.account-change-ungated` that have a
 * finding moved, because its `name` and `explanation` were reworded to say
 * so, a third case (no finding, the session-bound path now belongs to the
 * other check) was added for it, and every case of the new check was added;
 * the pin test again shows that no id, fingerprint or identity moved for a
 * case that already existed.
 *
 * It changed once more, on purpose, when `authn.lockout-disabled` gained three
 * more levels (lowering the count further, the strictest as the hard stop):
 * the one case of that check with a finding moved, and
 * `Evaluate.pin.unit.test.ts` again shows that no id, fingerprint or identity
 * did. Its evidence did not change: the count and window that level 1 also
 * raises are read from the same two evidence paths the check always had, each
 * guarded so the write only fires, and is only claimed, on the one documented
 * AM/Cloud default value a row of the allow-list lists as `from`.
 *
 * The table gained thirteen new rows, not moved ones, when six more
 * account-lockout realm checks were added (`authn.lockout-ineffective`,
 * `authn.lockout-count-high`, `authn.lockout-window-short`,
 * `authn.lockout-warning-enumeration`, `authn.lockout-attempts-not-stored`,
 * `authn.lockout-custom-attribute-orphaned`): every other digest in the table
 * stayed as it was.
 *
 * The table gained one more new row, not a moved one, when a second inline
 * fixture of `authn.lockout-disabled` (a customized count and window) proved
 * that level 1 leaves them alone instead of refusing: every other digest
 * stayed as it was.
 *
 * It grew once more, on a separate branch merged in alongside all of the
 * above, never to turn a run green, when the lockout-coverage analysis of the
 * journeys source (`./Journeys/LockoutCoverage`) added three more journey
 * checks, of an unbounded failing credential path, of a Retry Limit Decision
 * node with no Account Lockout node paired to it, and of such a node's own
 * outcome still diluting a realm's lockout fallback: their nineteen fixtures
 * together are new cases, and no other case moved. Four of those nineteen
 * cases moved again, without becoming new cases, when review corrected the
 * three checks' own text: internal research labels were removed from the
 * explanation of the unbounded-guessing check (one case moved) and of the
 * not-enforced check (one case moved), and the realm-fallback-diluted check's
 * own mitigation no longer claims to hold independently of the realm, only to
 * reduce the journey's dependence on it (two cases moved); no finding id or
 * fingerprint did.
 *
 * It moved once more again, still never to turn a run green, when a second
 * round of review found the three checks' own text still did not match live
 * evidence. The unbounded-guessing check's own mitigation now also names the
 * save-to-user setting the retry node needs, and the 20-simultaneous caveat
 * (one case moved). The not-enforced check's own title, name and risk
 * rationale now name both of its two shapes (no lock paired at all, or one
 * paired but not effective because the save-to-user setting is off), and its
 * own evidence gained a field that tells the two apart: the renamed case
 * moved, and a new case for the second shape was added, neither changing the
 * check's own id or fingerprint. The realm-fallback-diluted check's own
 * explanation and risk rationale now distinguish a diluted threshold from no
 * effective threshold at all, and its own mitigation's choice between them;
 * its two finding cases moved. No finding id or fingerprint changed in any of
 * this.
 *
 * And once more, for the same reason, when a third round of review and the
 * maintainer's decision followed it: the realm-fallback-diluted check now
 * reports only a journey with no lock of its own (its title, name, explanation,
 * rationale and mitigation were rewritten to match, its case of a journey that
 * locks the account became a clean one), the not-enforced check's rationale and
 * mitigation no longer offer a realm's setting as a substitute, and the
 * unbounded-guessing check's explanation and mitigation no longer claim more
 * than the code and the live tests show. No finding id or fingerprint changed.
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
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'probe',
        manual: { console: 'Probe' },
        reversible: true,
        preconditions: [],
        script,
        params: { p: { type: 'string', default: 'default' } },
      },
    ],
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
      mitigation: [
        {
          level: 1,
          strategy: 'manual',
          summary: 'by hand',
          manual: { console: 'Probe', docs: ['am:probe'] },
          reversible: true,
          preconditions: [],
        },
      ],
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

/**
 * The cases, for the pin of `Evaluate.pin.unit.test.ts`, which is about the names of the findings and reads the same corpus.
 * The pin imports this module with `describe` held back, so this module registers tests only through `describe`: never `it`, `test`, `beforeAll`, `beforeEach`, `afterAll` or `afterEach` at the top level of this file (the pin fails if it does).
 */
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
    check.mitigation[0].strategy === 'manual'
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
  'authn.lockout-disabled: lockout off is a finding': 'b10c62fdba40d7574a6f',
  'authn.lockout-disabled: lockout off is still a finding with a customized count and window':
    '15b1979d5a947d5ed893',
  'authn.lockout-disabled: lockout on is clean': '34cfc59c83ff102444db',
  'authn.lockout-ineffective: a count of 0 disables lockout silently':
    'c9aa880275a83979316e',
  'authn.lockout-ineffective: a window of 0 disables lockout silently':
    '4ed5d72e3e051a6cb6ad',
  'authn.lockout-ineffective: a negative count is flagged defensively':
    '269daf55ef448c144d47',
  'authn.lockout-ineffective: a positive count and window are clean':
    '4ebf1e753dd9405d0650',
  'authn.lockout-count-high: count 50 exceeds the policy ceiling':
    '134e390ca748dc923931',
  'authn.lockout-count-high: count 10 is at the ceiling, not over it':
    'c857ea97478dbaa4c2ec',
  'authn.lockout-window-short: a 10 minute window is shorter than the policy minimum':
    'd68f5a2f65c8cea3a203',
  'authn.lockout-window-short: a 300 minute window is not short':
    'fd777f24414d71f4725c',
  "authn.lockout-window-short: a window of 0 is authn.lockout-ineffective's finding, not this one":
    'fd777f24414d71f4725c',
  'authn.lockout-warning-enumeration: a warning count above 0 is a finding':
    '9756687b34e43b0931ec',
  'authn.lockout-warning-enumeration: a warning count of 0 is clean':
    '41f35f2fc3f017f6b913',
  'authn.lockout-attempts-not-stored: storage off is a finding':
    'c76fb82d4a2fd353a6ff',
  'authn.lockout-attempts-not-stored: storage on is clean':
    '6f19afe24ed80932dd58',
  'authn.lockout-custom-attribute-orphaned: both set is a finding':
    'eb9cfe175d76339abba9',
  'authn.lockout-custom-attribute-orphaned: neither set is clean':
    '170951a956c25afd3fe0',
  'authn.tree-cookie-not-httponly: journey cookie readable by scripts':
    '125972fcda15f04e25e5',
  'authn.tree-cookie-not-httponly: HttpOnly set is clean':
    '64113690d1e65a5d4dad',
  'session.idle-timeout-long: 30 minutes exceeds the 15 minute default':
    'e3d1ca7953a356609c63',
  'session.idle-timeout-long: 15 minutes is clean': '6752c2fdabe7204198d8',
  'session.max-time-long: 8 hours exceeds the default': '504085e92cedc5ef4c0f',
  'session.max-time-long: 2 hours is clean': '881b6802f9edbdd98e60',
  'oauth2.pkce-not-enforced: PKCE off (string value as exported)':
    '94c60e47d491fa8a62e6',
  'oauth2.pkce-not-enforced: PKCE enforced': '80db95e3b9e929df5936',
  'oauth2.client.insecure-redirect: http redirect is a finding':
    '3fb1534220c1ef25f7ba',
  'oauth2.client.insecure-redirect: https redirect is clean':
    '890afbc0a41b1294553b',
  'oauth2.client.insecure-redirect: an upper-case scheme is a finding':
    'b3513c518aea6b2dcf0e',
  'oauth2.client.insecure-redirect: a mixed-case scheme is a finding':
    'be1d43dcf262ab9e8aeb',
  'oauth2.client.insecure-redirect: a scheme after white space is a finding':
    'd532af17616c633e05e5',
  'oauth2.client.insecure-redirect: a wildcard host is a finding':
    '87a2347bc2c7893eaa62',
  'oauth2.client.implicit-grant: implicit is removed, others kept':
    '78117138a9103653ec31',
  'oauth2.client.implicit-grant: code flow only is clean':
    '395d938ab04640879141',
  'oauth2.client.password-grant: password grant is a finding':
    'd4b2db02149e61de76c7',
  'oauth2.client.password-grant: implicit only is clean for this check':
    '15bc83a4b781999f0a0e',
  'password.min-length: 8 is raised to the policy default':
    '55d0f60232bedf858d6e',
  'password.min-length: operator picks 14': '601d3940b1bdc84f7bdf',
  'password.min-length: 16 is clean': '78105ac6299a72e0133e',
  'password.min-length: a disabled validator with 20 enforces nothing':
    'dfa7189dd34d060ca615',
  'password.min-length: a disabled weak and an enabled strong validator is clean':
    '78105ac6299a72e0133e',
  'password.min-length: no length validator': '2e4ea3d48ae7eb7b9bc0',
  'password.min-length: an empty validator list': 'f8dddb079d8176802cbe',
  'password.min-length: no validator list': '7d89bb4c0efb3c65ee09',
  'password.min-length: a weak enabled validator beside a strong disabled one':
    '16713c702d7f50fb17af',
  'password.no-repeated-characters: policy lacks the validator':
    '1fe5a41caf11a1cf2515',
  'password.no-repeated-characters: policy has it': '43cdb99c5142dc7c655c',
  'password.no-repeated-characters: the validator is switched off':
    'df66581b63ca71d0201d',
  'password.no-repeated-characters: an empty validator list':
    '931c9dfab267a0f81390',
  'password.no-repeated-characters: no validator list': '310f2a09246c79421635',
  'password.no-dictionary: policy lacks the validator': 'ba0571e4a160e5afe8e2',
  'password.no-dictionary: policy has it': '62f9be819d69312d0019',
  'password.no-dictionary: the validator is switched off':
    '681b23853c61d8505478',
  'password.no-dictionary: an empty validator list': '254ac76615536dc0bf60',
  'password.no-dictionary: no validator list': '74b1c3619bab4013f743',
  'journey.gate-outcome-reaches-success: a deny outcome that leads to Success is a finding':
    '44c8edbbab549bd84598',
  'journey.gate-outcome-reaches-success: a deny outcome that leads to Success in a journey that another journey calls is a finding':
    '90d80ea3f01b3cbc0e0e',
  'journey.gate-outcome-reaches-success: a gate wired correctly is clean':
    '2b892bf9f50744f38f66',
  'journey.session-not-gated: the incident path is a finding':
    'e2d99d7fbd128a669273',
  'journey.session-not-gated: a journey that is used as an inner journey is still a finding':
    '78fe863cd3ba5687233c',
  'journey.session-not-gated: a gated journey is clean': '8ef1805ae528eb1e91ef',
  'journey.session-not-gated: a path past an opaque node is not definite':
    '8ef1805ae528eb1e91ef',
  'journey.session-not-gated-no-subject: a path with no identity source and no caller is a finding':
    '5df888ab2ec246898cb2',
  'journey.session-not-gated-no-subject: a gated journey is clean':
    '19a031940788e50f37b8',
  'journey.inner-journey-directly-callable: an ungated fragment that another journey evaluates is a finding':
    '1900ae9b73911c555ce4',
  'journey.inner-journey-directly-callable: a fragment that is already inner only is clean':
    '280b0007c655e226e861',
  'journey.inner-journey-directly-callable: a gated journey that others evaluate is clean':
    '280b0007c655e226e861',
  'journey.open-registration-session: a path that creates an account and issues a session is a finding':
    'aee7915f57f1b29f85d0',
  'journey.open-registration-session: a gated registration is clean':
    '019e4e42cce6b133b5f0',
  'journey.open-registration-session: a registration that waits for a verified mailbox is gated, so it is clean':
    '019e4e42cce6b133b5f0',
  'journey.session-bound-ungated: an ungated path from Get Session Data is a finding':
    '5a126460b2421805c85c',
  'journey.session-bound-ungated: a gated journey is clean':
    '5e71701796ee4dec17be',
  'journey.gate-condition-reaches-success: an expired outcome that leads to Success is a finding':
    '7d43c86dda80f6084df9',
  'journey.gate-condition-reaches-success: a gated journey is clean':
    '9e66deed3c3b5085a923',
  'journey.session-gate-unverifiable: a path past an unknown node is a finding':
    '8cf59a37090665a36365',
  'journey.session-gate-unverifiable: a gated journey is clean':
    '3c850717fc144b9f2ad2',
  'journey.custom-gate-undeclared: a decision-shaped unknown node is a finding':
    '3856f3bf8f0651e421e9',
  'journey.custom-gate-undeclared: a gated journey is clean':
    '69267df616ef284ac701',
  'journey.email-link-not-bound: a path past a link that is not bound is a finding':
    'b3828905fd2fc9addd58',
  'journey.email-link-not-bound: a journey whose link is bound is clean':
    'fa19117623917db832b7',
  'journey.lockout-unlock-unconditional: an unconditional unlock reachable with no credential proven first is a finding':
    'c67940aa7be7e745a075',
  'journey.lockout-unlock-unconditional: an unlock that rests on a node the table cannot classify is a doubt, never a critical finding':
    '084bcbc3593c8b186f64',
  'journey.lockout-unlock-unconditional: an unlock that only runs after the credential gate is clean':
    '084bcbc3593c8b186f64',
  'journey.lockout-unlock-unconditional: a fragment that is inner tree only is not reported by this check':
    '084bcbc3593c8b186f64',
  'journey.account-change-ungated: a noSession journey that patches a password it just collected is a finding':
    '197faa8cfc8cc5b60361',
  'journey.account-change-ungated: the same shape that issues a session is reported the same way':
    'b0d9de9d457850435c47',
  'journey.account-change-ungated: a path that rests on a node the table cannot classify is a doubt, never a critical finding':
    '76c609ee8dc07edd1a86',
  'journey.account-change-ungated: a patch that only runs after the credential gate is clean':
    '76c609ee8dc07edd1a86',
  'journey.account-change-ungated: a fragment that is inner tree only is not reported by this check':
    '76c609ee8dc07edd1a86',
  "journey.account-change-ungated: a path that starts from a Session Data node is not this check's finding: journey.account-change-ungated-session-bound reports it instead, at review":
    '76c609ee8dc07edd1a86',
  'journey.account-change-ungated-session-bound: a session-bound path that patches a password it just collected is a review finding':
    'a5bfe901cbceced9dcd6',
  "journey.account-change-ungated-session-bound: the fully-unauthenticated shape, with no prior session, is not this check's finding: journey.account-change-ungated reports it instead, at critical":
    '1e58732974655bfeeb8b',
  'journey.account-change-ungated-session-bound: a session-bound path that rests on a node the table cannot classify is a doubt, never a finding':
    '1e58732974655bfeeb8b',
  'journey.account-change-ungated-session-bound: a fragment that is inner tree only is not reported by this check':
    '1e58732974655bfeeb8b',
  'journey.no-anti-automation-signal: a gated password login with no anti-automation signal is a finding':
    '4d942df06bf29b13fbd2',
  'journey.no-anti-automation-signal: no session is issued, but the password can still be sprayed: still a finding':
    '4d942df06bf29b13fbd2',
  "journey.no-anti-automation-signal: a CAPTCHA or other weak-signal node in the journey's own graph clears the finding":
    'f090c15ea7d89ddf7cca',
  'journey.no-anti-automation-signal: a gate that is not one of the password node types (for example WebAuthn) is not reported':
    'f090c15ea7d89ddf7cca',
  'journey.no-anti-automation-signal: a journey that is not gated is left to the other journey checks':
    'f090c15ea7d89ddf7cca',
  'journey.no-anti-automation-signal: an inner tree that is not directly callable is not reported on its own':
    'f090c15ea7d89ddf7cca',
  'journey.no-anti-automation-signal: a disabled journey is not reported':
    'f090c15ea7d89ddf7cca',
  'authn.demo-key-alias: the demo key alias is a finding':
    'dcd6bd8bbf03b3ed4a28',
  'authn.demo-key-alias: another key alias is clean': 'fcb2c59ecde0357a1127',
  'oauth2.client.idtoken-not-encrypted: an openid client without encryption is a finding':
    '0afec42c95b744072d49',
  'oauth2.client.idtoken-not-encrypted: an encrypting client is clean':
    'ab8db50523778cdb99bf',
  'oauth2.client.password-grant: 1500 grant types and a 5000 character entry':
    '5b66e44ca9e0664266fb',
  'oauth2.client.implicit-grant: two clients whose ids differ beyond the cut':
    '6eed9a0c1a6a2011ccc2',
  'oauth2.client.insecure-redirect: user info in an address':
    'e2b9fe90cc803e8baa7d',
  'probe set: a list that holds a template': 'ea080a545614cbbafe3a',
  'probe set: a literal of 1400 items': '5e3aa1e33c725841a4cb',
  'probe set: a step that does not clear the finding': '6f9447492b563e224ec1',
  'probe remove-values: the values of a list': '3e3dc9882a14567e0ce3',
  'probe remove-values: matching an expression': 'dc144d2249c1994a7950',
  'probe remove-values: a list of 1500 items and a text of 5000 characters':
    'ec744724d1ec94988c0e',
  'probe add-element: a value that holds a template': '5eabd58f7bbbb3a21d97',
  'probe when: a step that is left out': 'f6ac4653a7da9efa8f23',
  'probe set-in-element: an element chosen by a predicate':
    '4af7b8a657537037b544',
  'probe set-in-element: a hostile value and a long type':
    '7ef0ac76cad11ecb7814',
  'probe foreach: one step for each item that a where keeps':
    'e5af8774f5d90df8cd49',
  'probe foreach: a step that turns the list into a scalar':
    'b1835fdedaefa9610b2c',
  'probe select: the element that the evaluation selects':
    '41b0988f463e098e28b4',
  'probe manual: no script and a parameter': 'eb553c04a7c77cffa943',
  'probe add-element: a literal of 1200 items and 20 levels':
    '89b9d307511a36818411',
  'probe set-in-element: a literal of 1200 items': 'f1830cbc63bcfbf53f1e',
  'probe set: a literal of 20 levels': '3da872ba1f355a8221cd',
  'probe remove-values: items that are lists and objects':
    '39f43a63c95bb4f6afda',
  'probe set-in-element: an element that has a type and an id':
    '68b50fb6c7bd00a2f855',
  'probe set-in-element: an element that has an id and no type':
    '9ee405fc26971ed54fb4',
  'probe set-in-element: an element that has neither a type nor an id':
    'ac9b5dd494710e05144f',
  'password.min-length: a parameter on its maximum': '125ed2c205e6cbb703e4',
  'password.min-length: a parameter on its minimum': 'fad534a3f3f31a865fb8',
  'oauth2.access-token-signing-quantum-vulnerable: client-side tokens signed with RSA':
    'cf790135bfe9425c9b39',
  'oauth2.access-token-signing-quantum-vulnerable: the flag as text':
    'f538bca23bb1fe30f653',
  'oauth2.access-token-signing-quantum-vulnerable: HMAC is not quantum-vulnerable':
    '4e1d3cd7b4e11e8fb5ec',
  'oauth2.access-token-signing-quantum-vulnerable: server-side tokens, but a client overrides to client-side tokens':
    '142bef4235eba63dd33e',
  'oauth2.access-token-signing-quantum-vulnerable: server-side tokens':
    '4e1d3cd7b4e11e8fb5ec',
  'oauth2.client.idtoken-signing-quantum-vulnerable: an OIDC client with RS256':
    'a53d893375a50714b914',
  'oauth2.client.idtoken-signing-quantum-vulnerable: an OIDC client with HS256':
    'dc597ddc2e575686d7c5',
  'oauth2.client.idtoken-signing-quantum-vulnerable: not an OIDC client':
    'dc597ddc2e575686d7c5',
  'oauth2.client.encryption-quantum-vulnerable: an encrypted ID token':
    '83209ae02e38d58c71f5',
  'oauth2.client.encryption-quantum-vulnerable: encryption that is off':
    '25c41de932d26b4e4d0b',
  'oauth2.client.encryption-quantum-vulnerable: userinfo that is JSON':
    '25c41de932d26b4e4d0b',
  'oauth2.client.encryption-quantum-vulnerable: encrypted introspection':
    '0271ad7c785cddac3241',
  'oauth2.client.encryption-quantum-vulnerable: another algorithm':
    '25c41de932d26b4e4d0b',
  'oauth2.client.encryption-rsa1-5: an encrypted ID token':
    '3a1cf7a464835379e8b5',
  'oauth2.client.encryption-rsa1-5: encryption that is off':
    '69d8b7a9fb537083b23f',
  'oauth2.client.encryption-rsa1-5: userinfo that is JSON':
    '69d8b7a9fb537083b23f',
  'oauth2.client.encryption-rsa1-5: encrypted introspection':
    '1cde49ed0f05a37a7299',
  'oauth2.client.encryption-rsa1-5: another algorithm': '69d8b7a9fb537083b23f',
  'oauth2.client.jwks-uri-not-https: keys over http': '3209d8fb5a20cc9e66a6',
  'oauth2.client.jwks-uri-not-https: an upper-case scheme':
    '99973bf17c4fe0c97e62',
  'oauth2.client.jwks-uri-not-https: keys over https': '164e5f957fb54bc1d573',
  'oauth2.client.jwks-uri-not-https: keys not loaded from an address':
    '164e5f957fb54bc1d573',
  'idm.access-policy-wildcard: the default rule of every authenticated user':
    'a31df9da85674f07e2b2',
  'idm.access-policy-wildcard: the default rule of the provisioning role':
    '59991c193014403ffd7f',
  'idm.access-policy-wildcard: narrowed to managed objects':
    'a26f2c34c4496dda550e',
  'idm.access-policy-wildcard: the rule of the administrator':
    'a26f2c34c4496dda550e',
  'idm.access-policy-wildcard: read only': 'a26f2c34c4496dda550e',
  'env.certificate-expired: a certificate in use': '6083dbeb9c9d645cd47e',
  'env.certificate-expired: one that is not in use': '3ac85a7eab1b82108c9b',
  'env.certificate-expired: another bucket': '3ac85a7eab1b82108c9b',
  'env.certificate-expiring: a certificate in use': 'ab681529031cd4145840',
  'env.certificate-expiring: one that is not in use': '9ccd908c56062e6c46a1',
  'env.certificate-expiring: another bucket': '9ccd908c56062e6c46a1',
  'oauth2.jwks-signing-key-quantum-vulnerable: an RSA signing key':
    'ee21719d38f44381edac',
  'oauth2.jwks-signing-key-quantum-vulnerable: an elliptic-curve signing key':
    'e3f97df26864f33cf0ee',
  'oauth2.jwks-signing-key-quantum-vulnerable: a key without a use':
    '7e656b18cc8e59c208f6',
  'oauth2.jwks-signing-key-quantum-vulnerable: an encryption key':
    '50f6bac376f5379453ed',
  'oauth2.jwks-signing-key-quantum-vulnerable: a type that is not quantum-vulnerable':
    '50f6bac376f5379453ed',
  'oauth2.jwks-encryption-key-quantum-vulnerable: an RSA encryption key':
    '92594fad9529efa6cd56',
  'oauth2.jwks-encryption-key-quantum-vulnerable: a key without a use':
    '62e1f7d16b8c812555f0',
  'oauth2.jwks-encryption-key-quantum-vulnerable: a signing key':
    '0e603fe7a977ae94d9d6',
  'oauth2.jwks-rsa-key-short: a short RSA key': '4e24cabd345251ff5dbe',
  'oauth2.jwks-rsa-key-short: a key of 2048 bits': 'a5b078a4bd7c0050d7fd',
  'oauth2.jwks-rsa-key-short: an elliptic-curve key': 'a5b078a4bd7c0050d7fd',
  'saml.signature-sha1: a SHA-1 signing algorithm': '0d7264d86e66df31bbb8',
  'saml.signature-sha1: a SHA-1 digest algorithm': 'fb4ba03baf29b9ce9c00',
  'saml.signature-sha1: SHA-256': 'de5df15f4ab19f464007',
  'saml.signature-sha1: no algorithm named': 'de5df15f4ab19f464007',
  'saml.signing-quantum-vulnerable: an RSA signing certificate':
    'c09cc3afc1cb3ba8d15b',
  'saml.signing-quantum-vulnerable: a DSA signing certificate':
    'fb05dcf45df26a007ff9',
  'saml.signing-quantum-vulnerable: no signing certificate':
    '13e0d9163a4a9c879a7b',
  'saml.encryption-quantum-vulnerable: an RSA encryption certificate':
    'cb824baf94e0ac3a28b7',
  'saml.encryption-quantum-vulnerable: no encryption certificate':
    '80f604ad9b3f3ade70a1',
  'secrets.signing-mapping-quantum-vulnerable: an RSA signing label':
    '13861fd3327f1faf3ad3',
  'secrets.signing-mapping-quantum-vulnerable: a SAML signing label':
    'addc7989f1c88eee722a',
  'secrets.signing-mapping-quantum-vulnerable: an HMAC signing label':
    '72f27fcf2c20fd684e1f',
  'secrets.signing-mapping-quantum-vulnerable: an encryption label':
    '72f27fcf2c20fd684e1f',
  'secrets.signing-mapping-quantum-vulnerable: a label whose key is not known':
    '72f27fcf2c20fd684e1f',
  'secrets.encryption-mapping-quantum-vulnerable: an RSA decryption label':
    'a9e039c2fc41c56179e9',
  'secrets.encryption-mapping-quantum-vulnerable: a symmetric encryption label':
    '8f93d7df115dfe0d3280',
  'secrets.encryption-mapping-quantum-vulnerable: a signing label':
    '8f93d7df115dfe0d3280',
  'secrets.mapping-secret-missing: the active secret is missing':
    'c111806ece74248d8b42',
  'secrets.mapping-secret-missing: an older secret is missing':
    '23634cbfadb1ba56af33',
  'secrets.mapping-secret-missing: every secret exists': 'bbc13b36f274c4f839d9',
  'journey.lockout-unbounded-guessing: a credential check whose failing outcome loops back with no Retry Limit node anywhere is a finding':
    '52cc51702d3c052ec834',
  'journey.lockout-unbounded-guessing: a loop that closes only through a node the table cannot classify is a doubt, never a critical finding':
    '1e9c4cf383e8c3cd70fa',
  'journey.lockout-unbounded-guessing: a credential check with no loop at all is clean':
    '1e9c4cf383e8c3cd70fa',
  'journey.lockout-unbounded-guessing: a disabled journey is not reported':
    '1e9c4cf383e8c3cd70fa',
  'journey.lockout-unbounded-guessing: a fragment that is inner tree only is not reported by this check':
    '1e9c4cf383e8c3cd70fa',
  'journey.lockout-unbounded-guessing: a transactional-only journey is not reported: its failures do not count':
    '1e9c4cf383e8c3cd70fa',
  'journey.lockout-not-enforced: a Retry Limit Decision node whose own outcome never reaches an Account Lockout node is a finding (case: no lock paired at all)':
    '1f388ff3d031cc215d8a',
  'journey.lockout-not-enforced: a Retry Limit Decision node whose own outcome does reach an Account Lockout node configured to lock is still a finding when the save-to-user setting is off (case: a lock is paired, but not effective in practice)':
    '33397ca574b2cc4f0abb',
  'journey.lockout-not-enforced: a path that rests on a node the table cannot classify, or whose own outcomes cannot be told apart, is a doubt, never a high finding':
    'fcf558dfc253bcba380c',
  "journey.lockout-not-enforced: the Retry Limit Decision node's own outcome reaches an Account Lockout node configured to lock: clean":
    'fcf558dfc253bcba380c',
  'journey.lockout-not-enforced: a disabled journey is not reported':
    'fcf558dfc253bcba380c',
  'journey.lockout-not-enforced: a fragment that is inner tree only is not reported by this check':
    'fcf558dfc253bcba380c',
  'journey.lockout-not-enforced: a transactional-only journey is not reported: its failures do not count':
    'fcf558dfc253bcba380c',
  "journey.lockout-realm-fallback-diluted: a Retry Limit Decision node whose own outcome still reaches Failure, with no lock of the journey's own, is a finding that names the dilution factor":
    'e537fb39e1ad3af91b90',
  'journey.lockout-realm-fallback-diluted: a journey that locks the account itself is not reported: its record carries no dilution':
    '88d0d15b3d3d8bf2fdc7',
  'journey.lockout-realm-fallback-diluted: a path that rests on a node the table cannot classify, or whose own outcomes cannot be told apart, is a doubt, never a medium finding':
    '88d0d15b3d3d8bf2fdc7',
  'journey.lockout-realm-fallback-diluted: a Retry Limit Decision node whose own outcome never reaches a top-level Failure is clean':
    '88d0d15b3d3d8bf2fdc7',
  'journey.lockout-realm-fallback-diluted: a disabled journey is not reported':
    '88d0d15b3d3d8bf2fdc7',
  'journey.lockout-realm-fallback-diluted: a fragment that is inner tree only is not reported by this check':
    '88d0d15b3d3d8bf2fdc7',
  'journey.lockout-realm-fallback-diluted: a transactional-only journey is not reported: its failures do not count':
    '88d0d15b3d3d8bf2fdc7',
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
