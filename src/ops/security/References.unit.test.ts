/**
 * Run tests
 *
 *        npm run test:only References.unit
 *
 * What names a journey, as the security module reads it before a change to the
 * journey: the holders that an answer of the reference read holds, the sentences
 * that a plan shows, the rules that refuse a change, and the digest that covers
 * all of them. Pure: no request, no tenant.
 */
import { JOURNEY_REFERENCE_SOURCES } from '../JourneyOps';
import {
  SECURITY_REFERENCES_BLIND_SPOT,
  SECURITY_REFERENCES_DEFAULT_JOURNEY,
  SECURITY_REFERENCES_DIRECT_HOLDER,
  SECURITY_REFERENCES_LABELS,
  SECURITY_REFERENCES_MAX_LISTED,
  SECURITY_REFERENCES_NONE,
  securityReferenceHolders,
  securityReferenceMessages,
  securityReferenceRefusal,
  type SecurityReferenceHolder,
} from './References';
import type { SecurityResolvedWrite } from './SecurityTypes';
import { securityWritesDigest } from './WriteApproval';

const journeyHolder = (journeyId: string, nodeId = 'n1') => ({
  source: 'journey',
  dependency: 'hard',
  journeyId,
  nodeId,
  nodeType: 'InnerTreeEvaluatorNode',
});
const settingHolder = (source: string, from: string) => ({
  source,
  dependency: 'hard',
  from,
});
const objectHolder = (source: string, id: string, dependency = 'hard') => ({
  source,
  dependency,
  id,
  from: 'advancedOAuth2ClientConfig.treeName',
});
const policyHolder = (id: string, applicationName = 'set') => ({
  source: 'policy',
  dependency: 'hard',
  id,
  name: id,
  applicationName,
  from: 'condition.authenticateToService',
});

const holdersOf = (references: unknown): SecurityReferenceHolder[] => {
  const holders = securityReferenceHolders(references);
  if (!holders) throw new Error('not read');
  return holders;
};

const writing = (path: string): SecurityResolvedWrite[] => [
  { op: 'set', path, from: false, to: true, writes: true },
];

describe('the types of holder', () => {
  it('have a name for every source that the library reads references from, so that no source is unreadable', () => {
    expect(Object.keys(SECURITY_REFERENCES_LABELS).sort()).toEqual(
      Object.values(JOURNEY_REFERENCE_SOURCES).sort()
    );
  });

  it('take a reference of every source', () => {
    const references = [
      journeyHolder('a'),
      settingHolder('authentication-settings', 'core.orgConfig'),
      settingHolder('self-service-trees', 'treeMapping.resetPassword'),
      settingHolder(
        'oauth2-provider',
        'advancedOAuth2Config.passwordGrantAuthService'
      ),
      objectHolder('oauth2-client', 'client-1'),
      objectHolder('saml2-provider', 'https://sp.example.com'),
      objectHolder('ai-agent', 'agent-1'),
      objectHolder('agent-group', 'group-1'),
      objectHolder('cimd-profile', 'profile-1'),
      objectHolder('theme', 'theme-1', 'soft'),
      policyHolder('policy-1'),
    ];
    const holders = holdersOf(references);
    expect(holders.map((holder) => holder.source).sort()).toEqual(
      references.map((reference) => reference.source).sort()
    );
    expect(holders.map((holder) => holder.id).sort()).toEqual(
      [
        'a',
        'core.orgConfig',
        'treeMapping.resetPassword',
        'advancedOAuth2Config.passwordGrantAuthService',
        'client-1',
        'https://sp.example.com',
        'agent-1',
        'group-1',
        'profile-1',
        'theme-1',
        'set/policy-1',
      ].sort()
    );
  });

  it('are listed in an order that does not depend on the order of the answer', () => {
    const references = [
      journeyHolder('b'),
      journeyHolder('a', 'n2'),
      journeyHolder('a', 'n1'),
    ];
    expect(holdersOf(references).map((holder) => holder.key)).toEqual(
      holdersOf([...references].reverse()).map((holder) => holder.key)
    );
  });
});

describe('an answer that cannot be read in full', () => {
  const revoked = () => {
    const made = Proxy.revocable([journeyHolder('a')], {});
    made.revoke();
    return made.proxy;
  };
  const sparse = () => {
    const list: unknown[] = [journeyHolder('a')];
    list[2] = journeyHolder('b');
    return list;
  };
  const getterEntry = () => {
    const list: unknown[] = [];
    Object.defineProperty(list, 0, {
      get: () => {
        throw new Error('the getter was called');
      },
      enumerable: true,
    });
    return list;
  };
  const getterMember = (name: string) => {
    const reference: Record<string, unknown> = journeyHolder('a');
    delete reference[name];
    Object.defineProperty(reference, name, {
      get: () => {
        throw new Error('the getter was called');
      },
      enumerable: true,
    });
    return [reference];
  };
  const revokedEntry = () => {
    const made = Proxy.revocable(journeyHolder('a'), {});
    made.revoke();
    return [made.proxy];
  };

  it.each<[string, () => unknown]>([
    ['nothing', () => undefined],
    ['null', () => null],
    ['a text', () => 'none'],
    ['an object', () => ({ length: 0 })],
    ['a Proxy of a list', () => new Proxy([], {})],
    ['a revoked Proxy', revoked],
    ['a sparse list', sparse],
    ['a list with a getter for an entry', getterEntry],
    ['an entry that is not an object', () => ['a']],
    ['an entry that is null', () => [null]],
    ['an entry that is a list', () => [[journeyHolder('a')]]],
    ['an entry that is a revoked Proxy', revokedEntry],
    ['a source that the library does not know', () => [{ source: 'x' }]],
    [
      'a source that is a name of Object.prototype',
      () => [{ source: '__proto__', dependency: 'hard', id: 'a' }],
    ],
    [
      'a dependency that is not one of the two',
      () => [{ ...journeyHolder('a'), dependency: 'medium' }],
    ],
    ['a journey with no name', () => [{ ...journeyHolder('a'), journeyId: 1 }]],
    ['a journey with an empty name', () => [journeyHolder('')]],
    [
      'an object with no id',
      () => [{ source: 'oauth2-client', dependency: 'hard' }],
    ],
    [
      'an id that is not text',
      () => [objectHolder('oauth2-client', { a: 1 } as never)],
    ],
    [
      'a setting with no field',
      () => [{ source: 'authentication-settings', dependency: 'hard' }],
    ],
    ['a source held by a getter', () => getterMember('source')],
    ['a name held by a getter', () => getterMember('journeyId')],
    ['a dependency held by a getter', () => getterMember('dependency')],
  ])('%s is not read', (_what, answer) => {
    expect(securityReferenceHolders(answer())).toBeUndefined();
  });

  it('is never taken for a shorter list: one bad entry makes the whole answer unreadable', () => {
    expect(
      securityReferenceHolders([journeyHolder('a'), { source: 'x' }])
    ).toBeUndefined();
  });

  it('does not take a member from a polluted Object.prototype', () => {
    Object.defineProperty(Object.prototype, 'journeyId', {
      value: 'polluted',
      configurable: true,
    });
    try {
      const reference: Record<string, unknown> = journeyHolder('a');
      delete reference.journeyId;
      expect(securityReferenceHolders([reference])).toBeUndefined();
    } finally {
      delete (Object.prototype as Record<string, unknown>).journeyId;
    }
  });
});

describe('the sentences', () => {
  it('say that nothing was found, and always what the library cannot see', () => {
    expect(securityReferenceMessages([])).toEqual([
      SECURITY_REFERENCES_NONE,
      SECURITY_REFERENCES_BLIND_SPOT,
    ]);
  });

  it('say the count of each type of holder and the names, the holders that need the journey by name first and the themes last', () => {
    expect(
      securityReferenceMessages(
        holdersOf([
          objectHolder('theme', 'theme-1', 'soft'),
          journeyHolder('checkout'),
          journeyHolder('alpha-login'),
          settingHolder('authentication-settings', 'core.orgConfig'),
          objectHolder('oauth2-client', 'client-1'),
        ])
      )
    ).toEqual([
      'Default journey settings of the realm that name it (1): "core.orgConfig"',
      'OAuth 2.0 clients that name it (1): "client-1"',
      'Journeys that name it (2): "alpha-login", "checkout"',
      'Themes that link it (1): "theme-1"',
      SECURITY_REFERENCES_BLIND_SPOT,
    ]);
  });

  it('count a journey once however many of its nodes name it', () => {
    const messages = securityReferenceMessages(
      holdersOf([journeyHolder('a', 'n1'), journeyHolder('a', 'n2')])
    );
    expect(messages[0]).toBe('Journeys that name it (1): "a"');
  });

  it(`list at most ${SECURITY_REFERENCES_MAX_LISTED} names in all, and count the rest`, () => {
    const messages = securityReferenceMessages(
      holdersOf([
        ...Array.from({ length: 15 }, (_, index) =>
          objectHolder(
            'oauth2-client',
            `client-${String(index).padStart(2, '0')}`
          )
        ),
        ...Array.from({ length: 12 }, (_, index) =>
          journeyHolder(`journey-${String(index).padStart(2, '0')}`)
        ),
        objectHolder('theme', 'theme-1', 'soft'),
      ])
    );
    expect(messages[0]).toBe(
      `OAuth 2.0 clients that name it (15): ${Array.from({ length: 15 }, (_, index) => `"client-${String(index).padStart(2, '0')}"`).join(', ')}`
    );
    expect(messages[1]).toBe(
      'Journeys that name it (12): "journey-00", "journey-01", "journey-02", "journey-03", "journey-04" and 7 more'
    );
    expect(messages[2]).toBe('Themes that link it (1): none listed');
  });

  it('mask the user info of a URL and a bearer credential, cut a long name and leave nothing that a terminal acts on', () => {
    const messages = securityReferenceMessages(
      holdersOf([
        objectHolder(
          'saml2-provider',
          'https://user:placeholder-pass-0011@localhost/sp'
        ),
        objectHolder('oauth2-client', `Bearer ${'a1b2'.repeat(4)}`),
        journeyHolder('line\none\u001b[31m\u009b\u2028\u202e"quoted"'),
        journeyHolder('x'.repeat(5000)),
      ])
    ).join('\n');
    expect(messages).not.toContain('placeholder-pass-0011');
    expect(messages).not.toContain('a1b2a1b2');
    expect(messages).toContain('https://***@localhost/sp');
    expect(messages).toContain('Bearer ***');
    expect(messages).toContain(`"${'x'.repeat(100)}..."`);
    for (const character of ['\u001b', '\u009b', '\u2028', '\u202e'])
      expect(messages).not.toContain(character);
    expect(messages).toContain('line\\none\\u001b[31m\\u{9b}');
    expect(messages).toContain('\\u{2028}\\u{202e}\\"quoted\\"');
  });

  it('take a name of Object.prototype as the name it is', () => {
    expect(
      securityReferenceMessages(
        holdersOf([journeyHolder('__proto__'), journeyHolder('constructor')])
      )[0]
    ).toBe('Journeys that name it (2): "__proto__", "constructor"');
  });

  it('stay short for 100,000 holders and count them all', () => {
    const many = Array.from({ length: 100_000 }, (_, index) =>
      journeyHolder(`journey-${index}`)
    );
    const holders = holdersOf(many);
    const messages = securityReferenceMessages(holders);
    expect(messages[0]).toContain('Journeys that name it (100000): ');
    expect(messages[0]).toContain(' and 99980 more');
    expect(messages.join('').length).toBeLessThan(2000);
    // the digest covers every holder: one that is not listed still changes it
    const other = holdersOf([
      ...many.slice(0, -1),
      journeyHolder('journey-zzz'),
    ]);
    expect(securityReferenceMessages(other)).toEqual(messages);
    const digestOf = (list: SecurityReferenceHolder[]) =>
      securityWritesDigest(
        writing('innerTreeOnly'),
        [],
        1,
        list.map((holder) => holder.key)
      );
    expect(digestOf(other)).not.toBe(digestOf(holders));
  });
});

describe('the digest', () => {
  const digest = (references?: string[]) =>
    securityWritesDigest(writing('innerTreeOnly'), [], 1, references);

  it('is the one of before when there is nothing that names the object', () => {
    expect(digest(undefined)).toBe(
      securityWritesDigest(writing('innerTreeOnly'), [])
    );
  });

  it('differs from a plan with no holder to one with a holder, and from a holder to another', () => {
    const none = digest([]);
    const one = digest(
      holdersOf([journeyHolder('a')]).map((holder) => holder.key)
    );
    const another = digest(
      holdersOf([journeyHolder('b')]).map((holder) => holder.key)
    );
    expect(new Set([digest(undefined), none, one, another]).size).toBe(4);
  });

  it('differs for a holder that changes how it depends on the journey', () => {
    const hard = holdersOf([objectHolder('theme', 't', 'hard')]);
    const soft = holdersOf([objectHolder('theme', 't', 'soft')]);
    expect(digest(hard.map((holder) => holder.key))).not.toBe(
      digest(soft.map((holder) => holder.key))
    );
  });
});

describe('what forbids a write', () => {
  const settings = settingHolder('authentication-settings', 'core.orgConfig');
  const hard = [
    settings,
    settingHolder('self-service-trees', 'treeMapping.a'),
    settingHolder(
      'oauth2-provider',
      'advancedOAuth2Config.passwordGrantAuthService'
    ),
    objectHolder('oauth2-client', 'c'),
    objectHolder('saml2-provider', 'p'),
    objectHolder('ai-agent', 'a'),
    objectHolder('agent-group', 'g'),
    objectHolder('cimd-profile', 'm'),
    policyHolder('q'),
  ];

  it.each(hard.map((reference) => [reference.source, reference]))(
    'makes a journey that %s needs no inner journey only',
    (_source, reference) => {
      expect(
        securityReferenceRefusal(
          holdersOf([reference]),
          writing('innerTreeOnly')
        )
      ).toBe(SECURITY_REFERENCES_DIRECT_HOLDER);
    }
  );

  it('leaves the write of innerTreeOnly to journeys and themes that name it', () => {
    expect(
      securityReferenceRefusal(
        holdersOf([journeyHolder('a'), objectHolder('theme', 't', 'soft')]),
        writing('innerTreeOnly')
      )
    ).toBeUndefined();
  });

  it.each(['enabled', 'noSession'])(
    'refuses %s on the default journey or the administrator journey of the realm, and on no other holder',
    (path) => {
      for (const from of ['core.orgConfig', 'core.adminAuthModule'])
        expect(
          securityReferenceRefusal(
            holdersOf([settingHolder('authentication-settings', from)]),
            writing(path)
          )
        ).toBe(SECURITY_REFERENCES_DEFAULT_JOURNEY);
      expect(
        securityReferenceRefusal(
          holdersOf([...hard.slice(1), journeyHolder('a')]),
          writing(path)
        )
      ).toBeUndefined();
    }
  );

  it('holds a write of a property that it does not know to both rules', () => {
    expect(
      securityReferenceRefusal(holdersOf([hard[3]]), writing('mustRun'))
    ).toBe(SECURITY_REFERENCES_DIRECT_HOLDER);
    expect(
      securityReferenceRefusal(holdersOf([settings]), writing('mustRun'))
    ).toBe(SECURITY_REFERENCES_DIRECT_HOLDER);
    expect(
      securityReferenceRefusal(holdersOf([settings]), writing(undefined))
    ).toBe(SECURITY_REFERENCES_DIRECT_HOLDER);
  });

  it('is decided by what the writes change, not by what they assert', () => {
    expect(
      securityReferenceRefusal(holdersOf(hard), [
        { op: 'assert', writes: false },
      ])
    ).toBeUndefined();
  });

  it('is nothing when nothing names the journey', () => {
    for (const path of ['innerTreeOnly', 'enabled', 'noSession', 'mustRun'])
      expect(securityReferenceRefusal([], writing(path))).toBeUndefined();
  });
});
