/**
 * Run tests
 *
 *        npm run test:only Analysis.emailLink
 *
 * The email link rules of the journey gating analysis: an Email Suspend node that does not look the account up is a gate
 * when its link is bound to the account by value, it is a softer finding when that cannot be shown, and it changes nothing
 * when the requester chose the account or the address. "As before the rules" below means the analysis of the same realm
 * with no Email Suspend node naming the address it mails.
 */
import {
  built,
  collects,
  evaluates,
  identifies,
  matrixLogin,
  matrixMain,
  matrixRegistration,
  node,
  page,
  realm,
  suspends,
  withoutLinkRules,
  type Built,
  type Part,
} from '../../../test/utils/SecurityEmailLinkKit';
import {
  FAILURE,
  journeyFindings,
  SUCCESS,
} from '../../../test/utils/SecurityJourneyKit';
import { seeded } from '../../../test/utils/SecurityScopedJourneysKit';
import {
  analyzeSessionGates,
  type SessionGateNode,
  type SessionGateRecord,
  type SessionGateSnapshot,
} from './Analysis';

const NOT_GATED = 'journey.session-not-gated';
const NO_SUBJECT = 'journey.session-not-gated-no-subject';
const UNBOUND = 'journey.email-link-not-bound';

const recordOf = (data: SessionGateSnapshot, name: string): SessionGateRecord =>
  analyzeSessionGates(data).find((record) => record._id === name);

/** The check that reports a journey of a realm, or `clean`. */
const reportOf = async (
  data: SessionGateSnapshot,
  name: string = 'j'
): Promise<string> =>
  (await journeyFindings(analyzeSessionGates(data)))[name]?.join(' ') ??
  'clean';

/** A journey `j` that collects the address, then goes on with the parts given, which start at `next`. */
const after = (
  parts: Record<string, Part>,
  attributes: string[] = ['mail']
): Built =>
  built('j', 'form', { form: collects(attributes, 'next'), ...parts });

/** A lookup by the address that found an account, then the parts given from `then` on. */
const found = (parts: Record<string, Part>, attributes?: string[]): Built =>
  after({ next: identifies('mail', 'then'), ...parts }, attributes);

/** A journey that only verifies the address it collects: nothing is looked up, so the link cannot be bound. */
const verify = built('matrix-verify', 'form', {
  form: collects(['mail'], 'link'),
  link: suspends('mail', SUCCESS),
});

describe('a registration that mails a link to the address the requester typed', () => {
  const data = realm(matrixRegistration, matrixLogin, matrixMain);

  it('is gated, and so is the journey that calls it: no finding for either', async () => {
    for (const record of analyzeSessionGates(data))
      expect([record._id, record.verdict]).toEqual([record._id, 'GATED']);
    // no bypass finding for either; matrix-login still reports the informational
    // anti-automation check, because its own graph is a password gate with no such signal
    expect(await journeyFindings(analyzeSessionGates(data))).toEqual({
      'matrix-login': ['journey.no-anti-automation-signal'],
    });
  });

  it('was a critical finding and a high one before the rules', async () => {
    expect(
      await journeyFindings(analyzeSessionGates(withoutLinkRules(data)))
    ).toEqual({
      'matrix-registration': [NOT_GATED],
      'matrix-main': [NO_SUBJECT],
      'matrix-login': ['journey.no-anti-automation-signal'],
    });
  });

  it.each([
    // found and active: the credentials are asked after the link, so the path is gated anyway
    ['exists', 'clean'],
    // found and inactive: nothing else proves who the requester is
    ['activate', UNBOUND],
    // not found: the link is followed by an account that is made, which is the finding of an open registration
    ['welcome', 'journey.open-registration-session'],
  ])(
    'is judged by each of its three links: %s gives %s',
    async (link, expected) => {
      const changed = realm(matrixRegistration, matrixLogin);
      changed.nodes = changed.nodes.map((configuration) =>
        configuration._id === `matrix-registration.${link}`
          ? { ...configuration, emailAttribute: 'backupMail' }
          : configuration
      );
      expect(await reportOf(changed, 'matrix-registration')).toBe(expected);
    }
  );
});

describe('the bypasses that look like a bound link', () => {
  const linkByMail = suspends('mail', SUCCESS);

  it('stays a finding when the account is looked up by a user name and the address is typed separately', async () => {
    const data = realm(
      built('j', 'form', {
        form: page(
          [
            ['ValidatedUsernameNode'],
            ['AttributeCollectorNode', { attributesToCollect: ['mail'] }],
          ],
          { outcome: 'lookup' }
        ),
        lookup: identifies('userName', 'link', 'link'),
        link: linkByMail,
      })
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('stays a finding when the account is looked up by another typed value, with no user name asked', async () => {
    const data = realm(
      after(
        {
          next: identifies('telephoneNumber', 'link'),
          link: linkByMail,
        },
        ['mail', 'telephoneNumber']
      )
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('is not bound when the last lookup was by another attribute, also when it found nothing', async () => {
    const data = realm(
      after(
        {
          next: identifies('telephoneNumber', FAILURE, 'link'),
          link: linkByMail,
        },
        ['mail', 'telephoneNumber']
      )
    );
    expect(await reportOf(data)).toBe(UNBOUND);
  });

  it.each([
    ['an Attribute Collector', collects(['mail'], 'link')],
    [
      'a collector inside a page',
      page([['AttributeCollectorNode', { attributesToCollect: ['mail'] }]], {
        outcome: 'link',
      }),
    ],
  ])(
    'stays a finding when %s asks for the address again after the account was found',
    async (_name, again) => {
      const data = realm(found({ then: again, link: linkByMail }));
      expect(await reportOf(data)).toBe(NOT_GATED);
      expect(recordOf(data, 'j')).toEqual(
        recordOf(withoutLinkRules(data), 'j')
      );
    }
  );

  it.each([
    ['a script that decides', { true: 'link', false: FAILURE }],
    ['a script that does not decide', { true: 'link', false: 'link' }],
  ])(
    'leaves %s between the lookup and the link as it was before the rules',
    async (_name, connections) => {
      const data = realm(
        found({
          then: node('ScriptedDecisionNode', connections),
          link: linkByMail,
        })
      );
      expect(recordOf(data, 'j')).toEqual(
        recordOf(withoutLinkRules(data), 'j')
      );
      expect(recordOf(data, 'j').verdict).not.toBe('GATED');
    }
  );

  it('is a finding when the link goes to another attribute that the requester typed, and unbound when it was not typed', async () => {
    const parts = { then: suspends('backupMail', SUCCESS) };
    expect(await reportOf(realm(found(parts, ['mail', 'backupMail'])))).toBe(
      NOT_GATED
    );
    expect(await reportOf(realm(found(parts)))).toBe(UNBOUND);
  });
});

describe('the state that a path carries to a link', () => {
  const link = suspends('mail', SUCCESS);
  const between = (part: Part): SessionGateSnapshot =>
    realm(found({ then: part, link }));

  it('is bound with the lookup by the address right before the link, and after a lookup that found nothing', async () => {
    expect(await reportOf(realm(found({ then: link })))).toBe('clean');
    expect(
      await reportOf(
        realm(after({ next: identifies('mail', FAILURE, 'link'), link: link }))
      )
    ).toBe('clean');
  });

  it('stays bound when the address is asked again after a lookup that found nothing, as in a retry', async () => {
    const data = realm(
      after({
        next: identifies('mail', 'link', 'form'),
        link: link,
      })
    );
    expect(await reportOf(data)).toBe('clean');
  });

  it.each([
    'ValidatedPasswordNode',
    'PasswordCollectorNode',
    'KbaCreateNode',
    'AcceptTermsAndConditionsNode',
    'TermsAndConditionsDecisionNode',
    'AccountActiveDecisionNode',
    'AccountLockoutNode',
    'AttributePresentDecisionNode',
    'AttributeValueDecisionNode',
    'ProfileCompletenessDecisionNode',
    'RetryLimitDecisionNode',
    'MessageNode',
    'product-CaptchaEnterpriseNode',
    'product-CaptchaNode',
    'product-ReCaptchaNode',
  ])('stays bound past a %s', async (type) => {
    expect(await reportOf(between(node(type, { outcome: 'link' })))).toBe(
      'clean'
    );
  });

  it.each([
    'ChoiceCollectorNode',
    'PatchObjectNode',
    'CookiePresenceDecisionNode',
    'SetSessionPropertiesNode',
    'PollingWaitNode',
  ])('is not bound past a %s', async (type) => {
    expect(await reportOf(between(node(type, { outcome: 'link' })))).toBe(
      UNBOUND
    );
  });

  it('is not bound past the deny outcome of a gate, which is still the wrong wire that it was', async () => {
    const data = between(
      node('IdentityStoreDecisionNode', { TRUE: SUCCESS, FALSE: 'link' })
    );
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
    expect(await reportOf(data)).toBe('journey.gate-outcome-reaches-success');
  });

  it.each([
    'SetStateNode',
    'QueryParameterNode',
    'RequestHeaderNode',
    'ValidatedUsernameNode',
    'UsernameCollectorNode',
    'ZeroPageLoginNode',
    'product-CertificateUserExtractorNode',
  ])(
    'stays a finding past a %s, which lets the requester name the account',
    async (type) => {
      const data = between(node(type, { outcome: 'link' }));
      expect(await reportOf(data)).toBe(NOT_GATED);
    }
  );

  it('stays a finding when the account is named after a link that is not bound', async () => {
    const data = realm(
      after({
        next: suspends('mail', 'name'),
        name: node('ValidatedUsernameNode', { outcome: SUCCESS }),
      })
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it.each([
    ['lists userName', ['mail', 'userName']],
    ['lists userName in another spelling', ['UserName']],
    ['says nothing readable about what it collects', undefined],
  ])('stays a finding past a collector that %s', async (_name, attributes) => {
    const data = between(collects(attributes, 'link'));
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('stays a finding when the address is asked again and the next lookup finds nothing', async () => {
    const data = realm(
      found({
        then: collects(['mail'], 'second'),
        second: identifies('mail', FAILURE, 'link'),
        link,
      })
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('stays a finding when another attribute found the account and the lookup by the address finds nothing', async () => {
    const data = realm(
      after(
        {
          next: identifies('telephoneNumber', 'byMail'),
          byMail: identifies('mail', FAILURE, 'link'),
          link,
        },
        ['mail', 'telephoneNumber']
      )
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('stays a finding when a user name was typed and the lookup by the address finds nothing', async () => {
    const data = realm(
      built('j', 'name', {
        name: node('ValidatedUsernameNode', { outcome: 'form' }),
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', FAILURE, 'link'),
        link,
      })
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('is a review for a verification of the address without any lookup', async () => {
    const data = realm(after({ next: link }));
    expect(recordOf(data, 'j')).toMatchObject({
      verdict: 'EMAIL_LINK_NOT_BOUND',
      identitySource: false,
      createsAccount: false,
    });
    expect(await reportOf(data)).toBe(UNBOUND);
  });

  it('is an open registration when an account is made after a link that is not bound', async () => {
    const data = realm(
      after({
        next: suspends('mail', 'create'),
        create: node('CreateObjectNode', { CREATED: SUCCESS }),
      })
    );
    expect(await reportOf(data)).toBe('journey.open-registration-session');
  });

  it('stays an open registration when the user name is asked before the link that precedes the new account', async () => {
    const data = realm(
      built('j', 'name', {
        name: collects(['userName'], 'form'),
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', FAILURE, 'link'),
        link: suspends('mail', 'create'),
        create: node('CreateObjectNode', { CREATED: SUCCESS }),
      })
    );
    expect(await reportOf(data)).toBe('journey.open-registration-session');
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('is a session-bound finding when the path starts from a session', async () => {
    const data = realm(
      after({
        next: node('SessionDataNode', { outcome: 'link' }),
        link,
      })
    );
    expect(await reportOf(data)).toBe('journey.session-bound-ungated');
  });

  it('never takes a link inside a page for bound', async () => {
    const data = realm(
      found({
        then: page([['EmailSuspendNode', { emailAttribute: 'mail' }]], {
          outcome: SUCCESS,
        }),
      })
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('is not bound when the lookup is inside a page, also with two lookups there', async () => {
    const lookup = (
      attribute: string
    ): [string, { identityAttribute: string }] => [
      'IdentifyExistingUserNode',
      { identityAttribute: attribute },
    ];
    const one = realm(
      after({ next: page([lookup('mail')], { true: 'link' }), link })
    );
    expect(await reportOf(one)).toBe(UNBOUND);
    const two = realm(
      after(
        {
          next: page([lookup('telephoneNumber'), lookup('mail')], {
            true: 'link',
          }),
          link,
        },
        ['mail', 'telephoneNumber']
      )
    );
    expect(await reportOf(two)).toBe(NOT_GATED);
  });

  it('is not bound when the attribute of the lookup cannot be read', async () => {
    const data = realm(after({ next: identifies(undefined, 'link'), link }));
    // the address was typed and the account may have been found by anything
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('leaves a node that looks the account up, or whose address cannot be read, as before the rules', async () => {
    const looked = realm(
      after({ next: suspends('mail', SUCCESS, { objectLookup: true }) })
    );
    expect(await reportOf(looked)).toBe('clean');
    const unnamed = realm(found({ then: suspends(undefined, SUCCESS) }));
    expect(await reportOf(unnamed)).toBe(NOT_GATED);
    const unread = realm(found({ then: link }));
    unread.unreadable = ['j.then'];
    expect(await reportOf(unread)).toBe('journey.session-gate-unverifiable');
  });

  it('lets a gate condition that reaches Success win over a link that is not bound', async () => {
    const data = realm(
      after({
        next: node('ChoiceCollectorNode', { mail: 'link', pass: 'gate' }),
        link,
        gate: node('IdentityStoreDecisionNode', {
          TRUE: FAILURE,
          EXPIRED: SUCCESS,
        }),
      })
    );
    expect(await reportOf(data)).toBe('journey.gate-condition-reaches-success');
  });

  it('lists a link that is not bound before a path that cannot be verified, and after a path with no gate', async () => {
    const choose = (other: string) =>
      realm(
        after({
          next: node('ChoiceCollectorNode', { mail: 'link', other }),
          link,
          script: node('ScriptedDecisionNode', {
            true: SUCCESS,
            false: SUCCESS,
          }),
        })
      );
    expect(await reportOf(choose('script'))).toBe(UNBOUND);
    expect(await reportOf(choose(SUCCESS))).toBe(NO_SUBJECT);
  });

  it('does not call a search that was cut short bound or unbound', () => {
    const data = realm(after({ next: link }));
    expect(
      analyzeSessionGates(data, { limits: { maxStates: 2 } })[0].verdict
    ).toBe('UNGATED_POSSIBLE');
  });

  it('keeps attributes that hold the separator of its state apart', async () => {
    const data = realm(
      after({ next: identifies('a|b"],["mail', 'link'), link: link }, [
        'mail',
        'a|b"],["mail',
      ])
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });
});

describe('a link and the journeys around it', () => {
  const join = evaluates('matrix-registration', SUCCESS);

  it('does not let the link of an inner journey hide that the parent asked for a user name', async () => {
    const data = realm(
      built('j', 'name', {
        name: node('ValidatedUsernameNode', { outcome: 'join' }),
        join,
      }),
      matrixRegistration,
      matrixLogin
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it.each([
    [
      'a lookup found an account before it',
      { then: join } as Record<string, Part>,
    ],
    [
      'a script ran before it',
      {
        then: node('ScriptedDecisionNode', { true: 'join', false: FAILURE }),
        join,
      } as Record<string, Part>,
    ],
    [
      'a node that cannot be judged ran before it',
      { then: node('NodeTypeOfTomorrow', { o: 'join' }), join } as Record<
        string,
        Part
      >,
    ],
  ])('does not trust the link of an inner journey when %s', (_name, parts) => {
    const data = realm(found(parts), matrixRegistration, matrixLogin);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
    expect(recordOf(data, 'j').verdict).not.toBe('GATED');
  });

  it('trusts the link of an inner journey further down as well', async () => {
    const data = realm(
      built('j', 'form', {
        form: collects(['mail'], 'middle'),
        middle: evaluates('matrix-middle', SUCCESS),
      }),
      built('matrix-middle', 'join', { join }),
      matrixRegistration,
      matrixLogin
    );
    expect(await journeyFindings(analyzeSessionGates(data))).toEqual({
      'matrix-login': ['journey.no-anti-automation-signal'],
    });
  });

  it('passes a link that is not bound on to the parent as a review', async () => {
    const data = realm(
      built('j', 'verify', { verify: evaluates('matrix-verify', SUCCESS) }),
      verify
    );
    expect(await journeyFindings(analyzeSessionGates(data))).toEqual({
      j: [UNBOUND],
      'matrix-verify': [UNBOUND],
    });
  });

  it('keeps the parent critical when it typed the address and found the account by another value', async () => {
    const data = realm(
      after(
        {
          next: identifies('telephoneNumber', 'verify'),
          verify: evaluates('matrix-verify', SUCCESS),
        },
        ['mail', 'telephoneNumber']
      ),
      verify
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('keeps the parent critical when the inner journey asks for the address again after the parent found the account', async () => {
    const data = realm(
      found({ then: evaluates('matrix-verify', SUCCESS) }),
      verify
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('keeps the parent critical when an inner journey asks for the address again after a link and looks it up', async () => {
    const pick = built(
      'matrix-pick',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', SUCCESS),
      },
      { innerTreeOnly: true }
    );
    const data = realm(
      after({
        next: suspends('mail', 'pick'),
        pick: evaluates('matrix-pick', SUCCESS),
      }),
      pick
    );
    expect(await reportOf(data)).not.toBe(UNBOUND);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('keeps the parent critical when an inner journey asked for the user name before the registration', async () => {
    const ask = built(
      'matrix-ask',
      'name',
      { name: node('UsernameCollectorNode', { outcome: SUCCESS }) },
      { innerTreeOnly: true }
    );
    const data = realm(
      built('j', 'ask', { ask: evaluates('matrix-ask', 'join'), join }),
      ask,
      matrixRegistration,
      matrixLogin
    );
    expect(await reportOf(data)).toBe(NO_SUBJECT);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('treats the other outcome of a journey that is gated by a link as the wrong wire of a gate, and not when the link is not trusted', async () => {
    const wrong = (entry: Record<string, Part>, at: string) =>
      realm(
        built('j', at, {
          ...entry,
          join: evaluates('matrix-registration', SUCCESS, SUCCESS),
        }),
        matrixRegistration,
        matrixLogin
      );
    expect(await reportOf(wrong({}, 'join'))).toBe(
      'journey.gate-outcome-reaches-success'
    );
    const named = wrong(
      { name: node('ValidatedUsernameNode', { outcome: 'join' }) },
      'name'
    );
    expect(await reportOf(named)).toBe(NOT_GATED);
  });

  it('ends on journeys that call each other', async () => {
    const data = realm(
      after({
        next: identifies('mail', 'link', 'other'),
        link: suspends('mail', SUCCESS),
        other: evaluates('matrix-other', SUCCESS),
      }),
      built('matrix-other', 'choice', {
        choice: node('ChoiceCollectorNode', { back: 'back', on: 'form' }),
        back: evaluates('j', SUCCESS),
        form: collects(['mail'], 'link'),
        link: suspends('mail', SUCCESS),
      })
    );
    expect(await journeyFindings(analyzeSessionGates(data))).toEqual({
      j: [UNBOUND],
      'matrix-other': [UNBOUND],
    });
  });
});

describe('an account that is chosen after a bound link', () => {
  /** A journey that looks the account up by the address it collects, mails the link, then goes on with the parts given from `then` on. */
  const past = (parts: Record<string, Part>, attributes?: string[]): Built =>
    found({ then: suspends('mail', 'on'), ...parts }, attributes);
  const name = node('ValidatedUsernameNode', { outcome: SUCCESS });
  const pick = built(
    'matrix-pick',
    'form',
    {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', SUCCESS),
    },
    { innerTreeOnly: true }
  );

  it.each([
    ['a user name is asked for', [past({ on: name })]],
    [
      'the address is asked for again and looked up',
      [
        past({
          on: collects(['mail'], 'second'),
          second: identifies('mail', SUCCESS),
        }),
      ],
    ],
    [
      'the account is looked up by another attribute',
      [past({ on: identifies('telephoneNumber', SUCCESS) })],
    ],
    [
      'an inner journey asks for the address again and looks it up',
      [past({ on: evaluates('matrix-pick', SUCCESS) }), pick],
    ],
  ] as [string, Built[]][])(
    'keeps the finding of a journey in which %s after the link, as before the rules',
    async (_name, journeys) => {
      const data = realm(...journeys);
      expect(await reportOf(data)).toBe(NOT_GATED);
      expect(recordOf(data, 'j')).toEqual(
        recordOf(withoutLinkRules(data), 'j')
      );
    }
  );

  it.each([
    ['nothing else is asked', { on: node('MessageNode', { o: SUCCESS }) }],
    [
      'the account is looked up again by the same address',
      { on: identifies('mail', SUCCESS) },
    ],
    [
      'the address is asked for again and not looked up',
      { on: collects(['mail'], SUCCESS) },
    ],
    [
      'the profile is completed',
      {
        on: collects(['givenName'], 'patch'),
        patch: node('PatchObjectNode', { PATCHED: SUCCESS }),
      },
    ],
  ] as [string, Record<string, Part>][])(
    'is as closed as behind a gate when %s',
    async (_name, parts) => {
      expect(await reportOf(realm(past(parts)))).toBe('clean');
    }
  );

  it('keeps the finding when an inner journey asks for the address again after its own link and the parent looks it up', async () => {
    const again = built(
      'matrix-again',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link'),
        link: suspends('mail', 'second'),
        second: collects(['mail'], SUCCESS),
      },
      { innerTreeOnly: true }
    );
    const data = realm(
      after({
        next: evaluates('matrix-again', 'lookup'),
        lookup: identifies('mail', SUCCESS),
      }),
      again
    );
    expect(recordOf(data, 'matrix-again').verdict).toBe('GATED');
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('takes an inner journey that an object lookup gates for a plain gate, though it passes a bound link on the way', async () => {
    const looked = built('matrix-looked', 'form', {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'link'),
      link: suspends('mail', 'second'),
      second: suspends('mail', SUCCESS, { objectLookup: true }),
    });
    const data = realm(
      built('j', 'name', {
        name: node('ValidatedUsernameNode', { outcome: 'go' }),
        go: evaluates('matrix-looked', SUCCESS),
      }),
      looked
    );
    expect(await reportOf(data)).toBe('clean');
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('remembers through a journey that is only probably gated that one of its paths depends on a link', async () => {
    const either = built('matrix-either', 'choice', {
      choice: node('AccountActiveDecisionNode', {
        true: 'form',
        false: 'script',
      }),
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'link'),
      link: suspends('mail', SUCCESS),
      script: node('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE }),
    });
    const data = realm(
      built('j', 'name', {
        name: node('ValidatedUsernameNode', { outcome: 'go' }),
        go: evaluates('matrix-middle', SUCCESS),
      }),
      built('matrix-middle', 'call', {
        call: evaluates('matrix-either', SUCCESS),
      }),
      either
    );
    expect(recordOf(data, 'matrix-middle').verdict).toBe('PROBABLY_GATED');
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });
});

describe('an account that is made after a bound link', () => {
  /** The registration of the address that no account has: the link, then the parts given from `on`. */
  const registration = (parts: Record<string, Part>): Built =>
    after({
      next: identifies('mail', FAILURE, 'link'),
      link: suspends('mail', 'on'),
      ...parts,
    });
  const create = (created: string, failed: string = FAILURE): Part =>
    node('CreateObjectNode', { CREATED: created, FAILURE: failed });
  const name = (to: string): Part =>
    node('ValidatedUsernameNode', { outcome: to });
  const login = built(
    'matrix-ask',
    'name',
    { name: name(SUCCESS) },
    { innerTreeOnly: true }
  );

  it.each([
    [
      'a user name is asked for after either outcome',
      [
        registration({
          on: create('name', 'name'),
          name: name(SUCCESS),
        }),
      ],
    ],
    [
      'a user name is asked for and looked up after it',
      [
        registration({
          on: create('name'),
          name: name('find'),
          find: identifies('userName', SUCCESS),
        }),
      ],
    ],
    [
      'the account is found by another typed value after it',
      [
        registration({
          on: create('phone'),
          phone: collects(['telephoneNumber'], 'find'),
          find: identifies('telephoneNumber', SUCCESS),
        }),
      ],
    ],
    [
      'an inner journey asks for a user name after it',
      [
        registration({
          on: create('ask'),
          ask: evaluates('matrix-ask', SUCCESS),
        }),
        login,
      ],
    ],
    [
      'the user name was asked before it and its failure reaches Success',
      [registration({ on: name('make'), make: create(SUCCESS, SUCCESS) })],
    ],
    [
      'the user name is chosen before the account is made',
      [registration({ on: name('make'), make: create(SUCCESS) })],
    ],
    [
      'a user name and a password are asked in a page before it is made',
      [
        registration({
          on: page([['ValidatedUsernameNode'], ['ValidatedPasswordNode']], {
            outcome: 'make',
          }),
          make: create(SUCCESS),
        }),
      ],
    ],
    [
      'the account is found by another typed value before it is made',
      [
        registration({
          on: collects(['telephoneNumber'], 'find'),
          find: identifies('telephoneNumber', 'make'),
          make: create(SUCCESS),
        }),
      ],
    ],
    [
      'an inner journey asks for a user name before it is made',
      [
        registration({
          on: evaluates('matrix-ask', 'make'),
          make: create(SUCCESS),
        }),
        login,
      ],
    ],
    [
      'an account is made again after a later user name',
      [
        registration({
          on: create('name'),
          name: name('make'),
          make: create(SUCCESS),
        }),
      ],
    ],
  ] as [string, Built[]][])(
    'keeps the finding that the journey had when %s',
    async (_name, journeys) => {
      const data = realm(...journeys);
      expect(await reportOf(data)).toBe('journey.open-registration-session');
      // the same record, but for the path: a way that a link now closes is not the one that is shown
      expect({ ...recordOf(data, 'j'), path: [] }).toEqual({
        ...recordOf(withoutLinkRules(data), 'j'),
        path: [],
      });
    }
  );

  it.each([
    ['nothing is asked', { on: create(SUCCESS) }],
    [
      'the names and a password are asked, and no user name',
      {
        on: page(
          [
            ['AttributeCollectorNode', { attributesToCollect: ['givenName'] }],
            ['ValidatedPasswordNode'],
          ],
          { outcome: 'make' }
        ),
        make: create(SUCCESS),
      },
    ],
  ] as [string, Record<string, Part>][])(
    'is as closed as behind a gate when %s before the account is made',
    async (_name, parts) => {
      expect(await reportOf(realm(registration(parts)))).toBe('clean');
    }
  );
});

describe('an inner journey whose link does not cover the journey that evaluates it', () => {
  const script = (to: string): Part =>
    node('ScriptedDecisionNode', { true: to, false: FAILURE });
  /** A reset journey: the account is looked up by the address, then the link, then a script. */
  const reset = built(
    'matrix-reset',
    'form',
    {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'link'),
      link: suspends('mail', 'script'),
      script: script(SUCCESS),
    },
    { innerTreeOnly: true }
  );
  const link = built(
    'matrix-link',
    'form',
    {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'link', 'link'),
      link: suspends('mail', SUCCESS),
    },
    { innerTreeOnly: true }
  );

  it.each([
    [
      'the deny outcome of a gate leads to it',
      [
        built('j', 'name', {
          name: node('ValidatedUsernameNode', { outcome: 'gate' }),
          gate: node('DataStoreDecisionNode', {
            TRUE: SUCCESS,
            FALSE: 'go',
          }),
          go: evaluates('matrix-reset', SUCCESS),
        }),
        reset,
      ],
      'journey.custom-gate-undeclared',
    ],
    [
      'the parent asked for a user name and a script follows the link',
      [
        built('j', 'name', {
          name: node('ValidatedUsernameNode', { outcome: 'go' }),
          go: evaluates('matrix-reset', SUCCESS),
        }),
        reset,
      ],
      'journey.custom-gate-undeclared',
    ],
    [
      'a script ran before it',
      [
        built('j', 'script', {
          script: script('go'),
          go: evaluates('matrix-link', SUCCESS),
        }),
        link,
      ],
      'journey.custom-gate-undeclared',
    ],
  ] as [string, Built[], string][])(
    'judges it as before the rules when %s, so that nothing rises and nothing is lost',
    async (_name, journeys, expected) => {
      const data = realm(...journeys);
      expect(await reportOf(data)).toBe(expected);
      expect(recordOf(data, 'j')).toEqual(
        recordOf(withoutLinkRules(data), 'j')
      );
    }
  );
});

describe('an address that is asked for again, wherever it is asked', () => {
  const asks: [string, Partial<SessionGateNode>] = [
    'AttributeCollectorNode',
    { attributesToCollect: ['mail'] },
  ];
  const looks: [string, Partial<SessionGateNode>] = [
    'IdentifyExistingUserNode',
    { identityAttribute: 'mail' },
  ];
  const link = suspends('mail', SUCCESS);
  const find = built(
    'matrix-find',
    'form',
    {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'again'),
      again: collects(['mail'], SUCCESS),
    },
    { innerTreeOnly: true }
  );
  const finds = (name: string, children: (typeof asks)[]): Built =>
    built(
      name,
      'page',
      { page: page(children, { outcome: SUCCESS }) },
      { innerTreeOnly: true }
    );

  it.each([
    [
      'in a page after the lookup of the page',
      [
        built('j', 'one', {
          one: page([asks, looks, asks], { outcome: 'link' }),
          link,
        }),
      ],
    ],
    [
      'in a page that looks the account up',
      [
        built('j', 'form', {
          form: collects(['mail'], 'one'),
          one: page([looks, asks], { outcome: 'link' }),
          link,
        }),
      ],
    ],
    [
      'by an inner journey after its own lookup',
      [built('j', 'go', { go: evaluates('matrix-find', 'link'), link }), find],
    ],
    [
      'by a page of an inner journey that looks the account up',
      [
        built('j', 'go', { go: evaluates('matrix-page', 'link'), link }),
        finds('matrix-page', [asks, looks, asks]),
      ],
    ],
    [
      'by an inner journey after its link, and looked up by the parent',
      [
        built('j', 'go', {
          go: evaluates('matrix-twice', 'lookup'),
          lookup: identifies('mail', SUCCESS),
        }),
        built(
          'matrix-twice',
          'form',
          {
            form: collects(['mail'], 'link'),
            link: suspends('mail', 'again'),
            again: collects(['mail'], SUCCESS),
          },
          { innerTreeOnly: true }
        ),
      ],
    ],
  ] as [string, Built[]][])(
    'keeps the finding when it is asked %s',
    async (_name, journeys) => {
      const data = realm(...journeys);
      expect(await reportOf(data)).not.toBe(UNBOUND);
      expect(await reportOf(data)).not.toBe('clean');
      expect(recordOf(data, 'j')).toEqual(
        recordOf(withoutLinkRules(data), 'j')
      );
    }
  );

  it('keeps the finding when another attribute found the account before the address did', async () => {
    const data = realm(
      after(
        {
          next: identifies('telephoneNumber', 'byMail'),
          byMail: identifies('mail', 'link'),
          link,
        },
        ['mail', 'telephoneNumber']
      )
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });
});

/** An inner journey that collects the address, looks it up and mails a link; it fails when no account is found. */
const mailsFound = (name: string, gate: Partial<SessionGateNode> = {}): Built =>
  built(
    name,
    'form',
    {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'link'),
      link: suspends('mail', SUCCESS, gate),
    },
    { innerTreeOnly: true }
  );

/** An inner journey that can also fail after the account was found: the link, then whether the account is active. Every way to Success finds the account. */
const failsAfterLink = (name: string): Built =>
  built(
    name,
    'form',
    {
      form: collects(['mail'], 'lookup'),
      lookup: identifies('mail', 'link'),
      link: suspends('mail', 'active'),
      active: node('AccountActiveDecisionNode', {
        true: SUCCESS,
        false: FAILURE,
      }),
    },
    { innerTreeOnly: true }
  );

/** An inner journey that asks for the password of a found account, and mails a link when none is found: it can succeed with no account found. */
const logsInOrMails = built(
  'matrix-either-way',
  'form',
  {
    form: collects(['mail'], 'lookup'),
    lookup: identifies('mail', 'password', 'link'),
    password: node('DataStoreDecisionNode', { TRUE: SUCCESS, FALSE: FAILURE }),
    link: suspends('mail', SUCCESS),
  },
  { innerTreeOnly: true }
);

describe('a retry around a journey that a link gates', () => {
  const WRONG_WIRE = 'journey.gate-outcome-reaches-success';
  /** The parent evaluates the journey, and its failed outcome leads back to it. */
  const again = (child: Built): SessionGateSnapshot =>
    realm(
      built('j', 'go', { go: evaluates(child.journey._id, SUCCESS, 'go') }),
      child
    );
  /** The same, with a step in front of the journey that the failed outcome leads back to. */
  const againBefore = (child: Built): SessionGateSnapshot =>
    realm(
      built('j', 'say', {
        say: node('MessageNode', { true: 'go', false: FAILURE }),
        go: evaluates(child.journey._id, SUCCESS, 'say'),
      }),
      child
    );

  it.each([
    ['back to the inner journey', again],
    ['back to a step in front of it', againBefore],
  ])(
    'is no finding when the failed outcome leads %s, as with an object lookup',
    async (_name, wired) => {
      expect(await reportOf(wired(mailsFound('matrix-verify')))).toBe('clean');
      expect(
        await reportOf(
          wired(mailsFound('matrix-verify', { objectLookup: true }))
        )
      ).toBe('clean');
    }
  );

  it('is no finding when the journey can fail after it found the account, and every success finds one', async () => {
    expect(await reportOf(again(failsAfterLink('matrix-pw')))).toBe('clean');
  });

  it('keeps the finding that the journey had, and claims no wrong wire, when it can succeed with what a failed attempt left', async () => {
    const data = again(logsInOrMails);
    expect(await reportOf(data)).toBe(NO_SUBJECT);
  });

  it('is a wrong wire when the failed outcome leads to Success, and no finding when it leads to Failure', async () => {
    const wired = (failed: string): SessionGateSnapshot =>
      realm(
        built('j', 'go', { go: evaluates('matrix-verify', SUCCESS, failed) }),
        mailsFound('matrix-verify')
      );
    expect(await reportOf(wired(SUCCESS))).toBe(WRONG_WIRE);
    expect(await reportOf(wired(FAILURE))).toBe('clean');
  });

  it('claims no wrong wire for a failed outcome that the journey cannot take', async () => {
    const sure = built(
      'matrix-sure',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link', 'link'),
        link: suspends('mail', SUCCESS),
      },
      { innerTreeOnly: true }
    );
    const data = realm(
      built('j', 'go', { go: evaluates('matrix-sure', FAILURE, SUCCESS) }),
      sure
    );
    // the way is followed as before the rules, and is rated as it was then
    expect(await reportOf(data)).toBe(NO_SUBJECT);
    expect(recordOf(data, 'j')).toEqual(recordOf(withoutLinkRules(data), 'j'));
  });

  it('is a wrong wire behind a bound link when the failed attempt chooses an account itself', async () => {
    const pick = built(
      'matrix-pick',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', FAILURE, 'link'),
        link: suspends('mail', SUCCESS),
      },
      { innerTreeOnly: true }
    );
    const data = realm(
      built('j', 'first', {
        first: evaluates('matrix-verify', 'go'),
        go: evaluates('matrix-pick', FAILURE, SUCCESS),
      }),
      mailsFound('matrix-verify'),
      pick
    );
    expect(await reportOf(data)).toBe(WRONG_WIRE);
  });

  it('is no wrong wire behind a bound link when the failed attempt chooses no account', async () => {
    const data = realm(
      built('j', 'first', {
        first: evaluates('matrix-first', 'go'),
        go: evaluates('matrix-verify', FAILURE, 'name'),
        name: node('ValidatedUsernameNode', { outcome: SUCCESS }),
      }),
      mailsFound('matrix-first'),
      mailsFound('matrix-verify')
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  it('is no wrong wire when the link is passed after the failed attempt, though the account is named later', async () => {
    const data = realm(
      built('j', 'go', {
        go: evaluates('matrix-verify', 'name', 'go'),
        name: node('ValidatedUsernameNode', { outcome: SUCCESS }),
      }),
      mailsFound('matrix-verify')
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
  });

  /** A first journey whose failed outcome leads on to a second one that a link gates. */
  const then = (first: Built): SessionGateSnapshot =>
    realm(
      built('j', 'first', {
        first: evaluates(first.journey._id, SUCCESS, 'second'),
        second: evaluates('matrix-verify', SUCCESS),
      }),
      first,
      mailsFound('matrix-verify')
    );

  it('leaves another journey trusted when the failed attempt could not have found an account', async () => {
    expect(await reportOf(then(mailsFound('matrix-first')))).toBe('clean');
  });

  it('leaves another journey trusted when only a way that cannot fail asks for the account', async () => {
    const either = built(
      'matrix-choose',
      'choice',
      {
        choice: node('AccountActiveDecisionNode', {
          true: 'name',
          false: 'form',
        }),
        name: node('ValidatedUsernameNode', { outcome: 'gate' }),
        gate: node('DataStoreDecisionNode', { TRUE: SUCCESS, FALSE: 'name' }),
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link'),
        link: suspends('mail', SUCCESS),
      },
      { innerTreeOnly: true }
    );
    expect(await reportOf(then(either))).toBe('clean');
  });

  it('distrusts a link after an inner journey that succeeded with a found account', async () => {
    const find = built(
      'matrix-lookup',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', SUCCESS),
      },
      { innerTreeOnly: true }
    );
    const data = realm(
      built('j', 'find', {
        find: evaluates('matrix-lookup', 'go'),
        go: evaluates('matrix-verify', SUCCESS),
      }),
      find,
      mailsFound('matrix-verify')
    );
    expect(await reportOf(data)).toBe(NO_SUBJECT);
  });

  it('counts what a journey found when it succeeded for its next run, unlike what a failed attempt of it leaves', async () => {
    // the first run stands inside a page, so that the path goes on from it with what it found and is not behind its link
    const data = realm(
      built('j', 'find', {
        find: page([['InnerTreeEvaluatorNode', { tree: 'matrix-verify' }]], {
          outcome: 'go',
        }),
        go: evaluates('matrix-verify', SUCCESS),
      }),
      mailsFound('matrix-verify')
    );
    expect(await reportOf(data)).toBe(NO_SUBJECT);
  });

  /** A journey that fails after it found the account, and goes another way, given here, when it found none. */
  const otherwise = (parts: Record<string, Part>): Built =>
    built(
      'matrix-other-way',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link', 'none'),
        link: suspends('mail', 'active'),
        active: node('AccountActiveDecisionNode', {
          true: SUCCESS,
          false: FAILURE,
        }),
        ...parts,
      },
      { innerTreeOnly: true }
    );

  it.each([
    [
      'passes a gate',
      { none: node('DataStoreDecisionNode', { TRUE: SUCCESS }) },
      'clean',
    ],
    [
      'makes an account, which does not undo what the first attempt found',
      {
        none: suspends('mail', 'make'),
        make: node('CreateObjectNode', { CREATED: SUCCESS }),
      },
      NO_SUBJECT,
    ],
    [
      'evaluates a journey that can keep the account',
      { none: evaluates('matrix-keeps', SUCCESS) },
      NO_SUBJECT,
    ],
  ] as [string, Record<string, Part>, string][])(
    'judges a retry by whether the way that finds no account %s',
    async (_name, parts, expected) => {
      const keeps = built(
        'matrix-keeps',
        'form',
        {
          form: collects(['mail'], 'lookup'),
          lookup: identifies('mail', 'link', 'link'),
          link: suspends('mail', SUCCESS),
        },
        { innerTreeOnly: true }
      );
      const data = realm(
        built('j', 'go', {
          go: evaluates('matrix-other-way', SUCCESS, 'go'),
        }),
        otherwise(parts),
        keeps
      );
      expect(await reportOf(data)).toBe(expected);
    }
  );

  it.each([
    ['one', 'other'],
    ['other', 'one'],
  ])(
    'keeps apart whether the account was found on this path or left by a failed attempt, %s before %s',
    async (first, second) => {
      const data = realm(
        built('j', 'go', {
          go: evaluates('matrix-pw', SUCCESS, 'branch'),
          branch: node('AccountActiveDecisionNode', {
            true: first,
            false: second,
          }),
          one: identifies('mail', 'again', FAILURE),
          other: identifies('mail', FAILURE, 'again'),
          again: evaluates('matrix-pw', SUCCESS),
        }),
        failsAfterLink('matrix-pw')
      );
      expect(await reportOf(data)).toBe(NOT_GATED);
    }
  );

  it.each([
    ['one', 'other'],
    ['other', 'one'],
  ])(
    'keeps apart which journey left an account behind, %s before %s',
    async (first, second) => {
      const data = realm(
        built('j', 'branch', {
          branch: node('AccountActiveDecisionNode', {
            true: first,
            false: second,
          }),
          one: evaluates('matrix-pw', SUCCESS, 'again'),
          other: evaluates('matrix-other-pw', SUCCESS, 'again'),
          again: evaluates('matrix-pw', SUCCESS),
        }),
        failsAfterLink('matrix-pw'),
        failsAfterLink('matrix-other-pw')
      );
      expect(await reportOf(data)).toBe(NO_SUBJECT);
    }
  );

  it.each([
    ['one', 'other'],
    ['other', 'one'],
  ])(
    'keeps apart whether a journey that a link gates failed on the way, %s before %s',
    async (first, second) => {
      const data = realm(
        after({
          next: node('ChoiceCollectorNode', { o: 'branch' }),
          branch: node('AccountActiveDecisionNode', {
            true: first,
            false: second,
          }),
          one: evaluates('matrix-verify', SUCCESS, 'end'),
          other: node('MessageNode', { o: 'end' }),
          end: node('MessageNode', { o: SUCCESS }),
        }),
        mailsFound('matrix-verify')
      );
      expect(await reportOf(data)).toBe(WRONG_WIRE);
    }
  );
});

describe('a finding that the rules leave as it was', () => {
  const WRONG_WIRE = 'journey.gate-outcome-reaches-success';
  /**
   * The record of a journey, as far as a baseline compares it, is the one that there was before the rules. The other
   * ways that it lists beside its path are not compared: they are those of the rules, which close a way past a link.
   */
  const unchanged = (
    data: SessionGateSnapshot,
    limits = {},
    name: string = 'j'
  ): void => {
    const [now, before] = [data, withoutLinkRules(data)].map((one) => {
      const {
        otherPaths: _otherPaths,
        morePaths: _morePaths,
        morePathsIsMinimum: _morePathsIsMinimum,
        ...record
      } = analyzeSessionGates(one, { limits }).find(
        (found) => found._id === name
      );
      return record;
    });
    expect(now).toEqual(before);
  };

  it('keeps its path, though a link on another way lets the search follow a loop once more', async () => {
    const data = realm(
      built('j', 'choose', {
        choose: node('ChoiceCollectorNode', {
          a: 'choose',
          b: SUCCESS,
          m: 'collect',
        }),
        collect: collects(['mail'], 'link'),
        link: suspends('mail', FAILURE),
      })
    );
    expect(await reportOf(data)).toBe(NO_SUBJECT);
    unchanged(data);
  });

  it('keeps its verdict, when a link that is not bound follows a failed gate', async () => {
    const data = realm(
      built('j', 'gate', {
        gate: node('DataStoreDecisionNode', { TRUE: SUCCESS, FALSE: 'link' }),
        link: suspends('mail', SUCCESS),
      })
    );
    expect(await reportOf(data)).toBe(WRONG_WIRE);
    unchanged(data);
  });

  it('keeps the path of a wrong wire, though the way that was rated worst is closed by its link', async () => {
    // the failed gate leads on to Success by itself, and the other way is behind a bound link
    const data = realm(
      found({
        then: node('AccountActiveDecisionNode', {
          true: 'link',
          false: 'gate',
        }),
        link: suspends('mail', SUCCESS),
        gate: node('DataStoreDecisionNode', { TRUE: FAILURE, FALSE: SUCCESS }),
      })
    );
    expect(await reportOf(data)).toBe(WRONG_WIRE);
    unchanged(data);
  });

  it('gives a wrong wire its verdict of now, when what made it so before is closed by a link', async () => {
    // the failed gate leads to Success only past the condition of another gate
    const data = realm(
      found({
        then: node('AccountActiveDecisionNode', {
          true: 'link',
          false: 'gate',
        }),
        link: suspends('mail', SUCCESS),
        gate: node('DataStoreDecisionNode', { TRUE: FAILURE, FALSE: 'store' }),
        store: node('IdentityStoreDecisionNode', {
          TRUE: FAILURE,
          FALSE: FAILURE,
          Expired: SUCCESS,
        }),
      })
    );
    expect(await reportOf(data)).toBe(WRONG_WIRE);
    expect(recordOf(withoutLinkRules(data), 'j').verdict).toBe(
      'UNGATED_DEFINITE'
    );
    expect(recordOf(data, 'j').verdict).toBe('GATE_CONDITION');
  });

  it('does not take a wrong wire that its link closes, though another way is rated the same', async () => {
    const data = realm(
      found({
        then: node('AccountActiveDecisionNode', {
          true: SUCCESS,
          false: 'link',
        }),
        link: suspends('mail', 'gate'),
        gate: node('DataStoreDecisionNode', { TRUE: FAILURE, FALSE: SUCCESS }),
      })
    );
    expect(await reportOf(withoutLinkRules(data))).toBe(WRONG_WIRE);
    expect(await reportOf(data)).toBe(NOT_GATED);
    expect(recordOf(data, 'j').denyReachesSuccess).toBe(false);
  });

  it('does not take a path that its link closes, though another way is rated the same', async () => {
    // of two ways of one rating the one by the outcome that comes first by name is shown: the one with the link
    const data = realm(
      found({
        then: node('AccountActiveDecisionNode', {
          true: SUCCESS,
          false: 'link',
        }),
        link: suspends('mail', SUCCESS),
      })
    );
    expect(await reportOf(data)).toBe(NOT_GATED);
    expect(recordOf(data, 'j').path.slice(-1)).toEqual([
      expect.stringContaining('true'),
    ]);
  });

  it('keeps the path of a wrong wire past a condition, whose verdict another way gives', async () => {
    // the loop is followed once more under the rules, so that their own wrong wire is a longer path
    const data = realm(
      built('j', 'choose', {
        choose: node('ChoiceCollectorNode', {
          a: 'choose',
          b: SUCCESS,
          c: 'gate',
          m: 'collect',
        }),
        gate: node('DataStoreDecisionNode', { TRUE: FAILURE, FALSE: 'store' }),
        store: node('IdentityStoreDecisionNode', {
          TRUE: FAILURE,
          FALSE: FAILURE,
          Expired: SUCCESS,
        }),
        collect: collects(['mail'], 'link'),
        link: suspends('mail', FAILURE),
      })
    );
    expect(await reportOf(data)).toBe(WRONG_WIRE);
    unchanged(data);
  });

  it('keeps the path of journeys that evaluate each other, which are answered as they were before the rules', () => {
    // what each of the three says depends on which of them was asked for first, and one of them loops past a link
    const data = realm(
      built('matrix-a', 'go', {
        go: evaluates('matrix-b', 'name', 'name'),
        name: node('ValidatedUsernameNode', { outcome: 'last' }),
        last: evaluates('matrix-c', SUCCESS),
      }),
      built('matrix-b', 'pick', {
        pick: node('AccountActiveDecisionNode', {
          true: 'on',
          false: SUCCESS,
        }),
        on: evaluates('matrix-c', SUCCESS),
      }),
      built('matrix-c', 'start', {
        start: node('AccountActiveDecisionNode', {
          true: 'collect',
          false: 'choose',
        }),
        collect: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'link'),
        link: suspends('mail', 'script'),
        script: node('ScriptedDecisionNode', { outcome: SUCCESS }),
        choose: node('ChoiceCollectorNode', { a: 'choose', b: 'who' }),
        who: identifies('mail', 'back'),
        back: evaluates('matrix-b', SUCCESS),
      })
    );
    unchanged(data, {}, 'matrix-c');
  });

  it('reads an inner journey whose name is no text', () => {
    const data = realm(
      found({
        then: suspends('mail', 'go'),
        go: node(
          'InnerTreeEvaluatorNode',
          { true: SUCCESS, false: FAILURE },
          { tree: Object.create(null) }
        ),
      })
    );
    expect(() => analyzeSessionGates(data)).not.toThrow();
  });

  it('keeps what a search that was cut short earlier says, where the search before the rules was cut too', () => {
    // the collected address makes the chain of messages two chains, so that the search is cut before it reaches the script
    const chain = Object.fromEntries(
      Array.from({ length: 6 }, (_, index) => [
        `m${index}`,
        node('MessageNode', { o: index < 5 ? `m${index + 1}` : FAILURE }),
      ])
    );
    const data = realm(
      built('j', 'choose', {
        choose: node('ChoiceCollectorNode', {
          a: 'collect',
          b: 'say',
          m: 'link',
          z: 'name',
        }),
        collect: collects(['mail'], 'm0'),
        say: node('MessageNode', { o: 'm0' }),
        ...chain,
        link: suspends('mail', FAILURE),
        name: node('ValidatedUsernameNode', { outcome: 'script' }),
        script: node('ScriptedDecisionNode', { outcome: SUCCESS }),
      })
    );
    const limits = { maxStates: 18 };
    expect(analyzeSessionGates(data, { limits })[0].identitySource).toBe(true);
    unchanged(data, limits);
  });
});

describe('two ways that meet with one thing different', () => {
  /** A journey that goes to `one` or to `other` from `branch`, in the order given. */
  const meeting = (
    entry: string,
    parts: Record<string, Part>,
    [first, second]: [string, string]
  ): SessionGateSnapshot =>
    realm(
      built('j', entry, {
        ...parts,
        branch: node('AccountActiveDecisionNode', {
          true: first,
          false: second,
        }),
      })
    );
  const message = (to: string): Part => node('MessageNode', { o: to });
  const create = (created: string, failed: string): Part =>
    node('CreateObjectNode', { CREATED: created, FAILURE: failed });
  const link = suspends('mail', SUCCESS);

  it.each([
    [
      'an account is named',
      'branch',
      {
        one: collects(['mail', 'userName'], 'lookup'),
        other: collects(['mail'], 'lookup'),
        // only the found outcome goes on, so that the two ways differ in the name alone where they meet at the link
        lookup: identifies('mail', 'link'),
        link,
      },
      NOT_GATED,
    ],
    [
      'the address may have changed',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'branch'),
        one: node('ChoiceCollectorNode', { o: 'link' }),
        other: message('link'),
        link,
      },
      UNBOUND,
    ],
    [
      'the mailed address is typed',
      'form',
      {
        form: collects(['telephoneNumber'], 'branch'),
        one: collects(['mail'], 'find'),
        other: collects(['givenName'], 'find'),
        find: identifies('telephoneNumber', 'link'),
        link,
      },
      NOT_GATED,
    ],
    [
      'the address is typed after the account was found',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'branch'),
        one: collects(['mail'], 'link'),
        other: collects(['givenName'], 'link'),
        link,
      },
      NOT_GATED,
    ],
    [
      'another attribute found an account',
      'form',
      {
        form: collects(['mail', 'telephoneNumber'], 'branch'),
        one: identifies('telephoneNumber', 'byMail', FAILURE),
        other: identifies('telephoneNumber', FAILURE, 'byMail'),
        byMail: identifies('mail', 'link'),
        link,
      },
      NOT_GATED,
    ],
    [
      'the last lookup is by another attribute',
      'form',
      {
        form: collects(['mail', 'telephoneNumber'], 'branch'),
        one: identifies('mail', FAILURE, 'link'),
        other: identifies('telephoneNumber', FAILURE, 'link'),
        link,
      },
      UNBOUND,
    ],
    [
      'a bound link was passed',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'branch'),
        one: suspends('mail', 'end'),
        other: message('end'),
        end: message(SUCCESS),
      },
      NOT_GATED,
    ],
    [
      'the address is typed after the link',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', FAILURE, 'link'),
        link: suspends('mail', 'branch'),
        one: collects(['mail'], 'again'),
        other: collects(['givenName'], 'again'),
        again: identifies('mail', SUCCESS),
      },
      NOT_GATED,
    ],
    [
      'a link that is not bound was passed',
      'form',
      {
        form: collects(['mail'], 'lookup'),
        lookup: identifies('mail', 'choice'),
        choice: node('ChoiceCollectorNode', { o: 'branch' }),
        one: suspends('mail', 'end'),
        other: message('end'),
        end: message(SUCCESS),
      },
      NOT_GATED,
    ],
  ] as [string, string, Record<string, Part>, string][])(
    'keeps them apart when in one %s, in both orders',
    async (_name, entry, parts, expected) => {
      for (const order of [
        ['one', 'other'],
        ['other', 'one'],
      ] as [string, string][])
        expect([order, await reportOf(meeting(entry, parts, order))]).toEqual([
          order,
          expected,
        ]);
    }
  );

  it('keeps apart whether the account was made, when both outcomes of Create Object lead to the same node', async () => {
    // only the made account takes the place of what the script may have chosen
    const data = realm(
      after({
        next: identifies('mail', FAILURE, 'link'),
        link: suspends('mail', 'script'),
        script: node('ScriptedDecisionNode', { outcome: 'create' }),
        create: create('end', 'end'),
        end: message(SUCCESS),
      })
    );
    expect(await reportOf(data)).toBe('journey.session-gate-unverifiable');
  });

  it.each([
    ['one', 'other'],
    ['other', 'one'],
  ])(
    'keeps apart whether a way depends on a link of an inner journey, %s before %s',
    async (first, second) => {
      const either = built(
        'matrix-either',
        'choice',
        {
          choice: node('AccountActiveDecisionNode', {
            true: 'form',
            false: 'script',
          }),
          form: collects(['mail'], 'lookup'),
          lookup: identifies('mail', 'link'),
          link,
          script: node('ScriptedDecisionNode', {
            true: SUCCESS,
            false: FAILURE,
          }),
        },
        { innerTreeOnly: true }
      );
      // the two ways differ in nothing else where they meet again: both have collected the address and looked it up
      const middle = built('matrix-middle', 'form', {
        form: collects(['mail'], 'branch'),
        branch: node('AccountActiveDecisionNode', {
          true: first,
          false: second,
        }),
        one: evaluates('matrix-either', 'end'),
        other: node('ScriptedDecisionNode', { true: 'end', false: FAILURE }),
        end: identifies('mail', 'done'),
        done: message(SUCCESS),
      });
      const data = realm(
        built('j', 'name', {
          name: node('ValidatedUsernameNode', { outcome: 'go' }),
          go: evaluates('matrix-middle', SUCCESS),
        }),
        middle,
        either
      );
      expect(await reportOf(data)).toBe(NOT_GATED);
    }
  );
});

describe('a node that cannot be judged after a link that no found account stood behind', () => {
  const script = (to: string): Part =>
    node('ScriptedDecisionNode', { outcome: to });
  const unknown = (to: string): Part =>
    node('NodeTypeOfTomorrow', { outcome: to });
  const create = (to: string): Part =>
    node('CreateObjectNode', { CREATED: to, FAILURE });
  /** The address that no account has, then the link, then the parts given from `on`. */
  const registration = (parts: Record<string, Part>): Built =>
    after({
      next: identifies('mail', FAILURE, 'link'),
      link: suspends('mail', 'on'),
      ...parts,
    });
  const UNVERIFIABLE = 'journey.session-gate-unverifiable';

  it.each([
    ['an unknown node', { on: unknown(SUCCESS) }, UNVERIFIABLE],
    ['a script that does not decide', { on: script(SUCCESS) }, UNVERIFIABLE],
    [
      'a script that decides',
      {
        on: node('ScriptedDecisionNode', { true: SUCCESS, false: FAILURE }),
      },
      'journey.custom-gate-undeclared',
    ],
    [
      'a node after the account was made',
      { on: create('then'), then: unknown(SUCCESS) },
      UNVERIFIABLE,
    ],
  ] as [string, Record<string, Part>, string][])(
    'keeps the finding for %s',
    async (_name, parts, expected) => {
      const data = realm(registration(parts));
      expect(await reportOf(data)).toBe(expected);
    }
  );

  it('is clean when the account is made after the node, as in a registration', async () => {
    const data = realm(
      registration({ on: script('create'), create: create(SUCCESS) })
    );
    expect(await reportOf(data)).toBe('clean');
  });

  it('is clean when the lookup had found the account that the link goes to, as behind any gate', async () => {
    const data = realm(
      found({ then: suspends('mail', 'on'), on: unknown(SUCCESS) })
    );
    expect(await reportOf(data)).toBe('clean');
  });

  it.each([
    [
      'the link is in an inner journey and the node in the parent',
      [
        built('j', 'go', {
          go: evaluates('matrix-fresh', 'then'),
          then: unknown(SUCCESS),
        }),
        built(
          'matrix-fresh',
          'form',
          {
            form: collects(['mail'], 'lookup'),
            lookup: identifies('mail', FAILURE, 'link'),
            link: suspends('mail', SUCCESS),
          },
          { innerTreeOnly: true }
        ),
      ],
    ],
    [
      'the node is an inner journey that is only probably gated',
      [
        registration({ on: evaluates('matrix-check', SUCCESS) }),
        built(
          'matrix-check',
          'check',
          {
            check: node('ScriptedDecisionNode', {
              true: SUCCESS,
              false: FAILURE,
            }),
          },
          { innerTreeOnly: true }
        ),
      ],
      'journey.custom-gate-undeclared',
    ],
    [
      'the node is in an inner journey after the link',
      [
        registration({ on: evaluates('matrix-custom', SUCCESS) }),
        built(
          'matrix-custom',
          'custom',
          { custom: unknown(SUCCESS) },
          { innerTreeOnly: true }
        ),
      ],
    ],
  ] as [string, Built[], string?][])(
    'keeps the finding when %s',
    async (_name, all, expected = UNVERIFIABLE) => {
      expect(await reportOf(realm(...all))).toBe(expected);
    }
  );

  it.each([
    ['one', 'other'],
    ['other', 'one'],
  ])(
    'keeps apart whether an account stood behind the link, %s before %s',
    async (first, second) => {
      const data = realm(
        after({
          next: node('AccountActiveDecisionNode', {
            true: first,
            false: second,
          }),
          one: identifies('mail', 'link', FAILURE),
          other: identifies('mail', FAILURE, 'link'),
          link: suspends('mail', 'again'),
          again: identifies('mail', 'custom', FAILURE),
          custom: unknown(SUCCESS),
        })
      );
      expect(await reportOf(data)).toBe(UNVERIFIABLE);
    }
  );

  it.each([
    ['one', 'other'],
    ['other', 'one'],
  ])(
    'keeps apart whether a node came after it since the last account was made, %s before %s',
    async (first, second) => {
      const data = realm(
        registration({
          on: unknown('make'),
          make: create('branch'),
          branch: node('AccountActiveDecisionNode', {
            true: first,
            false: second,
          }),
          one: unknown('end'),
          other: node('MessageNode', { o: 'end' }),
          end: node('MessageNode', { o: SUCCESS }),
        })
      );
      expect(await reportOf(data)).toBe(UNVERIFIABLE);
    }
  );
});

describe('a node configuration that cannot be asked whether it looks the account up', () => {
  const data = (configuration: (id: string) => SessionGateNode) => {
    const made = realm(found({ then: suspends('mail', SUCCESS) }));
    made.nodes = made.nodes.map((one) =>
      one._id === 'j.then' ? configuration(one._id) : one
    );
    return made;
  };

  it('does not make the analysis fail', () => {
    const hostile = data(
      (id) =>
        new Proxy({ _id: id, emailAttribute: 'mail' } as SessionGateNode, {
          getOwnPropertyDescriptor: () => {
            throw new Error('not to be asked');
          },
        })
    );
    expect(() => analyzeSessionGates(hostile)).not.toThrow();
  });

  it('is not taken to look the account up from what Object.prototype holds', () => {
    const silent = data((id) => ({ _id: id }));
    const prototype = Object.prototype as unknown as Record<string, unknown>;
    let verdict: string;
    try {
      prototype.objectLookup = true;
      verdict = recordOf(silent, 'j').verdict;
    } finally {
      delete prototype.objectLookup;
    }
    expect(verdict).toBe('UNGATED_DEFINITE');
  });
});

/** The nodes that keep a link bound, to put around what a variant is about. */
const KEEPERS = [
  'AcceptTermsAndConditionsNode',
  'AccountActiveDecisionNode',
  'AttributePresentDecisionNode',
  'MessageNode',
  'product-ReCaptchaNode',
];

/** A chain of parts, in order, from `s0` to Success. */
const chain = (
  name: string,
  steps: ((to: string) => Part)[],
  extra: Parameters<typeof built>[3] = {}
): Built =>
  built(
    name,
    's0',
    Object.fromEntries(
      steps.map((step, index) => [
        `s${index}`,
        step(index + 1 < steps.length ? `s${index + 1}` : SUCCESS),
      ])
    ),
    extra
  );

const plain =
  (type: string) =>
  (to: string): Part =>
    node(type, { outcome: to });

/** Up to `most` nodes that keep a link bound. */
const keepers = (random: () => number, most: number) =>
  Array.from({ length: Math.floor(random() * (most + 1)) }, () =>
    plain(KEEPERS[Math.floor(random() * KEEPERS.length)])
  );

describe('against the analysis before the rules', () => {
  const askAgain = [
    (to: string) => collects(['mail'], to),
    (to: string) => collects(['givenName', 'mail'], to),
    (to: string) =>
      page([['AttributeCollectorNode', { attributesToCollect: ['mail'] }]], {
        outcome: to,
      }),
  ];
  const nameTheAccount = [
    plain('ValidatedUsernameNode'),
    plain('UsernameCollectorNode'),
    plain('ZeroPageLoginNode'),
    plain('QueryParameterNode'),
    plain('SetStateNode'),
    plain('RequestHeaderNode'),
    (to: string) => collects(['userName'], to),
    (to: string) => collects(['mail', 'userName'], to),
    (to: string) => collects(undefined, to),
    (to: string) => page([['ValidatedUsernameNode']], { outcome: to }),
  ];
  const collectMail = (to: string) => collects(['mail'], to);
  const lookUp = (to: string) => identifies('mail', to);
  const sendLink = (to: string) => suspends('mail', to);
  const pickOne = <T>(random: () => number, list: T[]): T =>
    list[Math.floor(random() * list.length)];

  it('judges a journey in which the address is asked again after a found lookup exactly as before, whatever else keeps the link bound', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = seeded(seed);
      const steps = (again: boolean) => [
        collectMail,
        ...keepers(random, 2),
        lookUp,
        ...keepers(random, 2),
        ...(again ? [pickOne(random, askAgain)] : []),
        ...keepers(random, 2),
        sendLink,
      ];
      const data = realm(chain('j', steps(true)));
      expect([seed, recordOf(data, 'j')]).toEqual([
        seed,
        recordOf(withoutLinkRules(data), 'j'),
      ]);
      expect(recordOf(data, 'j').verdict).toBe('UNGATED_DEFINITE');
      // the same journey without asking again is bound, so the comparison can fail
      expect(recordOf(realm(chain('j', steps(false))), 'j').verdict).toBe(
        'GATED'
      );
    }
  });

  it('judges a journey that asks the address again in another journey than the lookup exactly as before', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const random = seeded(seed);
      const sends = chain('matrix-send', [
        pickOne(random, askAgain),
        ...keepers(random, 2),
        sendLink,
      ]);
      const data = realm(
        chain('j', [
          collectMail,
          ...keepers(random, 2),
          lookUp,
          ...keepers(random, 2),
          () => evaluates('matrix-send', SUCCESS),
        ]),
        sends
      );
      expect([seed, recordOf(data, 'j')]).toEqual([
        seed,
        recordOf(withoutLinkRules(data), 'j'),
      ]);
      expect(recordOf(data, 'j').verdict).toBe('UNGATED_DEFINITE');
    }
  });

  it('judges a parent that names the account and calls a journey with a bound link exactly as before', () => {
    const bound = chain('matrix-bound', [collectMail, lookUp, sendLink]);
    const middle = built('matrix-middle', 'call', {
      call: evaluates('matrix-bound', SUCCESS),
    });
    for (let seed = 1; seed <= 300; seed++) {
      const random = seeded(seed);
      const child =
        seed % 3 === 0
          ? 'matrix-middle'
          : seed % 3 === 1
            ? 'matrix-bound'
            : 'matrix-registration';
      const before = keepers(random, 2);
      const between = keepers(random, 2);
      const namer = pickOne(random, nameTheAccount);
      const parent = (named: boolean) =>
        realm(
          chain('j', [
            ...before,
            ...(named ? [namer] : []),
            ...between,
            () => evaluates(child, SUCCESS),
          ]),
          bound,
          middle,
          matrixRegistration,
          matrixLogin
        );
      const data = parent(true);
      expect([seed, recordOf(data, 'j')]).toEqual([
        seed,
        recordOf(withoutLinkRules(data), 'j'),
      ]);
      expect(recordOf(data, 'j').verdict).toBe('UNGATED_DEFINITE');
      // without the node that names the account the link of the inner journey counts, so the comparison can fail
      expect(recordOf(parent(false), 'j').verdict).toBe('GATED');
    }
  });
});
