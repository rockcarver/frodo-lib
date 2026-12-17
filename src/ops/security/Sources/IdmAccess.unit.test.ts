/**
 * Run tests
 *
 *        npm run test:only IdmAccess.unit
 *
 * The Identity Management access source: the identity of a rule, the derivation
 * of the rules from what the platform answers, and the source that reads them.
 * Synthetic rules in the shapes that the vendor publishes, no tenant, no
 * request: the read is replaced by a function of the test.
 */
import { jest } from '@jest/globals';
import StateImpl, { type State } from '../../../shared/State';
import {
  withPollutedObjects,
  withPollutedPrototypes,
} from '../../../test/utils/SecurityLoopbackKit';
import { FrodoError } from '../../FrodoError';
import type { readConfigEntity } from '../../IdmConfigOps';
import { SecuritySourceNotApplicableError } from '../Evaluate';
import {
  deriveIdmAccessRules,
  IDM_ACCESS_MAX_RULES,
  IDM_ACCESS_MAX_TEXT,
  IDM_ACCESS_NOT_ON_CLASSIC,
  idmAccessRuleIdentity,
  readIdmAccessEntity,
  readIdmAccessSecuritySource,
} from './IdmAccess';

const PROVISIONING = 'internal/role/platform-provisioning';
const AUTHORIZED = 'internal/role/openidm-authorized';

/** One rule in the shape that the vendor publishes: roles and methods are text, separated by commas. */
const rule = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  pattern: 'policy/*',
  roles: AUTHORIZED,
  methods: 'read,action',
  actions: '*',
  ...over,
});

const entity = (...configs: unknown[]) => ({ _id: 'access', configs });

/** The sentence of a refusal, or the failure of the test when the call does not refuse. */
function refusal(call: () => unknown): string {
  try {
    call();
  } catch (error) {
    expect(error).toBeInstanceOf(FrodoError);
    return (error as Error).message;
  }
  throw new Error('the call did not refuse');
}

const PREFIX = 'Error reading security IDM access rules';

describe('the identity of an access rule', () => {
  const parts = {
    pattern: 'policy/*',
    roles: [AUTHORIZED],
    methods: ['action', 'read'],
    actions: ['*'],
    servlet: '',
    excludePatterns: [] as string[],
  };

  it('is the JSON of the parts in a fixed order: this text is pinned, a writer finds a rule by it', () => {
    expect(idmAccessRuleIdentity(parts)).toBe(
      `["policy/*",["${AUTHORIZED}"],["action","read"],["*"],"",[]]`
    );
  });

  it.each([
    ['the pattern', { pattern: 'policy/managed/*' }],
    ['a role', { roles: [PROVISIONING] }],
    ['a method', { methods: ['read'] }],
    ['an action', { actions: ['patch'] }],
    ['the servlet', { servlet: 'a' }],
    ['an excluded pattern', { excludePatterns: ['policy/a'] }],
  ])('differs when %s differs', (_what, over) => {
    expect(idmAccessRuleIdentity({ ...parts, ...over })).not.toBe(
      idmAccessRuleIdentity(parts)
    );
  });

  it('cannot be made the same by moving text between the parts', () => {
    // the parts hold a quote, a comma and a bracket: text that would run two parts together in a plain join
    const one = { ...parts, roles: ['a","b'], methods: [] as string[] };
    const two = { ...parts, roles: ['a', 'b'], methods: [] as string[] };
    expect(idmAccessRuleIdentity(one)).not.toBe(idmAccessRuleIdentity(two));
    const three = { ...parts, pattern: 'x],["y', roles: [] as string[] };
    const four = { ...parts, pattern: 'x', roles: ['y'] };
    expect(idmAccessRuleIdentity(three)).not.toBe(idmAccessRuleIdentity(four));
  });

  it('writes a control character, a line break and a lone surrogate as an escape, so that it is safe to show', () => {
    const identity = idmAccessRuleIdentity({
      ...parts,
      pattern: 'a\u0000b\nc\u001b[31md\ud800',
    });
    expect(identity).toMatch(/^[ -~]*$/);
    expect(identity).toContain('\\u0000');
    expect(identity).toContain('\\n');
    expect(identity).toContain('\\u001b');
    expect(identity).toContain('\\ud800');
  });
});

describe('the rules that an answer holds', () => {
  it('derives one record for each rule, with lists, in the order of the answer, and nothing else', () => {
    const rules = deriveIdmAccessRules(
      entity(
        rule(),
        rule({ roles: PROVISIONING }),
        rule({
          pattern: '*',
          methods: 'update,patch,action',
          actions: 'patch',
          customAuthz: 'ownDataOnly()',
          description: 'a note that is not read',
        })
      )
    );
    expect(rules).toEqual([
      {
        _id: `["policy/*",["${AUTHORIZED}"],["action","read"],["*"],"",[]]`,
        pattern: 'policy/*',
        roles: [AUTHORIZED],
        methods: ['action', 'read'],
        actions: ['*'],
        hasCustomAuthz: false,
      },
      {
        _id: `["policy/*",["${PROVISIONING}"],["action","read"],["*"],"",[]]`,
        pattern: 'policy/*',
        roles: [PROVISIONING],
        methods: ['action', 'read'],
        actions: ['*'],
        hasCustomAuthz: false,
      },
      {
        _id: `["*",["${AUTHORIZED}"],["action","patch","update"],["patch"],"",[]]`,
        pattern: '*',
        roles: [AUTHORIZED],
        methods: ['action', 'patch', 'update'],
        actions: ['patch'],
        hasCustomAuthz: true,
      },
    ]);
  });

  it('derives no rule from an answer that holds none', () => {
    expect(deriveIdmAccessRules(entity())).toEqual([]);
  });

  it('reads a text of items by commas and a list of texts alike, trimmed, each once, in order', () => {
    const [fromText] = deriveIdmAccessRules(
      entity(rule({ roles: ' b , a,, b ,' }))
    );
    expect(fromText.roles).toEqual(['a', 'b']);
    const [fromList] = deriveIdmAccessRules(
      entity(rule({ roles: ['b', ' a, c ', 'b', ''] }))
    );
    expect(fromList.roles).toEqual(['a', 'b', 'c']);
    // a text and a list that say the same thing are one rule
    const [same, other] = deriveIdmAccessRules(
      entity(rule({ roles: 'a,b' }), rule({ roles: ['b', 'a'] }))
    ) as { roles: string[] }[];
    expect(same.roles).toEqual(['a', 'b']);
    expect(other).toBeUndefined();
  });

  it('reads roles and the pattern exactly, and methods and actions in lower case', () => {
    const [read] = deriveIdmAccessRules(
      entity(
        rule({ roles: 'Admin', methods: ' READ, Action', actions: '*, Patch' })
      )
    );
    expect(read.roles).toEqual(['Admin']);
    expect(read.methods).toEqual(['action', 'read']);
    expect(read.actions).toEqual(['*', 'patch']);
    // roles differ by case, and so do the identities
    const two = deriveIdmAccessRules(
      entity(rule({ roles: 'Admin' }), rule({ roles: 'admin' }))
    );
    expect(two).toHaveLength(2);
    // the pattern keeps every blank
    const [spaced, plain] = deriveIdmAccessRules(
      entity(rule({ pattern: ' policy/* ' }), rule())
    );
    expect(spaced.pattern).toBe(' policy/* ');
    expect(plain.pattern).toBe('policy/*');
    expect(spaced._id).not.toBe(plain._id);
  });

  it('reads the excluded patterns exactly: two rules that exclude patterns that differ only in case are two rules', () => {
    const [upper, lower] = deriveIdmAccessRules(
      entity(
        rule({ excludePatterns: 'Policy/*' }),
        rule({ excludePatterns: 'policy/*' })
      )
    );
    expect(lower).toBeDefined();
    expect(upper._id).not.toBe(lower._id);
    expect(upper._id).toBe(
      `["policy/*",["${AUTHORIZED}"],["action","read"],["*"],"",["Policy/*"]]`
    );
    expect(lower._id).toBe(
      `["policy/*",["${AUTHORIZED}"],["action","read"],["*"],"",["policy/*"]]`
    );
    // so a rule with a script and one without are not made one rule by the case of an excluded pattern
    const [withScript, without] = deriveIdmAccessRules(
      entity(
        rule({ excludePatterns: ['A'], customAuthz: 'a script' }),
        rule({ excludePatterns: ['a'] })
      )
    );
    expect(withScript.hasCustomAuthz).toBe(true);
    expect(without.hasCustomAuthz).toBe(false);
  });

  it('reads a pattern that is only blanks as a pattern, exactly as it is, and never as no pattern', () => {
    const [blanks, one] = deriveIdmAccessRules(
      entity(rule({ pattern: '  ' }), rule({ pattern: ' ' }))
    );
    expect(blanks.pattern).toBe('  ');
    expect(one.pattern).toBe(' ');
    expect(blanks._id).not.toBe(one._id);
    expect(blanks._id).toBe(
      `["  ",["${AUTHORIZED}"],["action","read"],["*"],"",[]]`
    );
    // only a pattern that is the empty text is no pattern
    expect(
      refusal(() => deriveIdmAccessRules(entity(rule({ pattern: '' }))))
    ).toBe(`${PREFIX}: rule 1 has no pattern`);
  });

  it('reads a member that is not there as no item, and a rule with no roles is a rule', () => {
    const [bare] = deriveIdmAccessRules(entity({ pattern: 'a' }));
    expect(bare).toMatchObject({
      pattern: 'a',
      roles: [],
      methods: [],
      actions: [],
      hasCustomAuthz: false,
    });
  });

  it('puts the servlet and the excluded patterns into the identity and nowhere else', () => {
    const [plain, servlet, excluded] = deriveIdmAccessRules(
      entity(
        rule(),
        rule({ servlet: ' a ' }),
        rule({ excludePatterns: 'b, a' })
      )
    );
    expect(new Set([plain._id, servlet._id, excluded._id]).size).toBe(3);
    expect(servlet._id).toBe(
      `["policy/*",["${AUTHORIZED}"],["action","read"],["*"],"a",[]]`
    );
    expect(excluded._id).toBe(
      `["policy/*",["${AUTHORIZED}"],["action","read"],["*"],"",["a","b"]]`
    );
    for (const record of [servlet, excluded])
      expect(Object.keys(record).sort()).toEqual(
        [
          '_id',
          'actions',
          'hasCustomAuthz',
          'methods',
          'pattern',
          'roles',
        ].sort()
      );
    // null stands for a servlet and for excluded patterns that are not set
    const [nulls] = deriveIdmAccessRules(
      entity(rule({ servlet: null, excludePatterns: null, customAuthz: null }))
    );
    expect(nulls._id).toBe(plain._id);
    expect(nulls.hasCustomAuthz).toBe(false);
  });

  it('makes one rule of rules that are the same, and says that it has a custom script only when every one has', () => {
    const script = { customAuthz: 'a script' };
    expect(
      deriveIdmAccessRules(
        entity(rule(), rule(), rule({ roles: ` ${AUTHORIZED} ` }))
      )
    ).toHaveLength(1);
    const withScript = (...flags: boolean[]) =>
      deriveIdmAccessRules(
        entity(...flags.map((flag) => rule(flag ? script : {})))
      );
    expect(withScript(true, true)).toMatchObject([{ hasCustomAuthz: true }]);
    expect(withScript(true, false)).toMatchObject([{ hasCustomAuthz: false }]);
    expect(withScript(false, true)).toMatchObject([{ hasCustomAuthz: false }]);
    expect(withScript(false, false)).toMatchObject([{ hasCustomAuthz: false }]);
  });

  it('never gives the script of a rule to anything: only whether there is one', () => {
    const marker = 'MARKER-SCRIPT-TEXT';
    const rules = deriveIdmAccessRules(
      entity(rule({ customAuthz: `${marker} && true` }))
    );
    expect(rules[0].hasCustomAuthz).toBe(true);
    expect(JSON.stringify(rules)).not.toContain(marker);
    for (const blank of ['', ' ', '\n\t'])
      expect(
        deriveIdmAccessRules(entity(rule({ customAuthz: blank })))[0]
          .hasCustomAuthz
      ).toBe(false);
    // a script of any length is only looked at for text that is not a blank
    expect(
      deriveIdmAccessRules(
        entity(rule({ customAuthz: 'x'.repeat(IDM_ACCESS_MAX_TEXT * 4) }))
      )[0].hasCustomAuthz
    ).toBe(true);
  });

  it('shows a control character of a pattern as an escape in the identity', () => {
    const [record] = deriveIdmAccessRules(
      entity(rule({ pattern: 'a\u0000b\nc\ud800' }))
    );
    expect(record._id).toMatch(/^[ -~]*$/);
    expect(record.pattern).toBe('a\u0000b\nc\ud800');
  });

  it('reads the words of the prototype of an object as plain text', () => {
    const [record] = deriveIdmAccessRules(
      entity(
        rule({
          roles: '__proto__,constructor,toString',
          methods: 'hasOwnProperty',
          actions: '__proto__',
        })
      )
    );
    expect(record.roles).toEqual(['__proto__', 'constructor', 'toString']);
    expect(record.methods).toEqual(['hasownproperty']);
    expect(Object.getPrototypeOf(record)).toBe(Object.getPrototypeOf({}));
    // a member that JSON makes an own member named __proto__ is not one of the members that are read
    const parsed = JSON.parse(
      '{"configs":[{"pattern":"p","__proto__":{"roles":"x"},"constructor":"y"}]}'
    );
    expect(deriveIdmAccessRules(parsed)).toMatchObject([
      { pattern: 'p', roles: [] },
    ]);
  });

  it('accepts the most rules, the longest text and the longest list that it reads', () => {
    expect(
      deriveIdmAccessRules(
        entity(
          ...Array.from({ length: IDM_ACCESS_MAX_RULES }, (_, index) =>
            rule({ pattern: `p${index}` })
          )
        )
      )
    ).toHaveLength(IDM_ACCESS_MAX_RULES);
    expect(
      deriveIdmAccessRules(
        entity(rule({ pattern: 'p'.repeat(IDM_ACCESS_MAX_TEXT) }))
      )[0].pattern
    ).toHaveLength(IDM_ACCESS_MAX_TEXT);
    expect(
      deriveIdmAccessRules(
        entity(rule({ roles: Array.from({ length: 1000 }, (_, i) => `r${i}`) }))
      )[0].roles
    ).toHaveLength(1000);
  });
});

describe('an answer that cannot be read as access rules is refused, and no rule is skipped', () => {
  const fixed = (reason: string) => `${PREFIX}: ${reason}`;

  it.each([
    ['null', null],
    ['a number', 5],
    ['a text', 'text'],
    ['a list', [rule()]],
    ['a date', new Date(0)],
    ['a map', new Map()],
    ['nothing', undefined],
  ])('refuses %s as the answer', (_what, answer) => {
    expect(refusal(() => deriveIdmAccessRules(answer))).toBe(
      fixed('the answer is not an access configuration')
    );
  });

  it.each([
    ['no rules member', { _id: 'access' }],
    ['rules that are an object', { configs: { 0: rule(), length: 1 } }],
    ['rules that are a text', { configs: 'text' }],
    ['rules that are null', { configs: null }],
  ])('refuses an answer with %s', (_what, answer) => {
    expect(refusal(() => deriveIdmAccessRules(answer))).toBe(
      fixed('the answer holds no list of rules')
    );
  });

  it('refuses more rules than it reads, rather than reading some of them', () => {
    expect(
      refusal(() =>
        deriveIdmAccessRules(
          entity(...Array(IDM_ACCESS_MAX_RULES + 1).fill(rule()))
        )
      )
    ).toBe(fixed(`the answer has more than ${IDM_ACCESS_MAX_RULES} rules`));
  });

  it.each([
    ['null', null],
    ['a number', 5],
    ['a text', 'policy/*'],
    ['a list', [rule()]],
  ])('refuses a rule that is %s, and names its position', (_what, bad) => {
    expect(refusal(() => deriveIdmAccessRules(entity(rule(), bad)))).toBe(
      fixed('rule 2 is not an object')
    );
  });

  it.each([
    ['missing', {}],
    ['empty', { pattern: '' }],
    ['a number', { pattern: 5 }],
    ['null', { pattern: null }],
    ['a list', { pattern: ['policy/*'] }],
  ])('refuses a rule whose pattern is %s', (_what, bad) => {
    expect(refusal(() => deriveIdmAccessRules(entity(bad)))).toBe(
      fixed('rule 1 has no pattern')
    );
  });

  it.each(['roles', 'methods', 'actions', 'excludePatterns'])(
    'refuses %s that are neither text nor a list of text',
    (member) => {
      const reason = fixed(
        'rule 1 has a member that is neither text nor a list of text'
      );
      for (const bad of [5, true, { a: 1 }])
        expect(
          refusal(() => deriveIdmAccessRules(entity(rule({ [member]: bad }))))
        ).toBe(reason);
      if (member !== 'excludePatterns')
        expect(
          refusal(() => deriveIdmAccessRules(entity(rule({ [member]: null }))))
        ).toBe(reason);
    }
  );

  it('refuses a list with an item that is not text, and a list with a hole', () => {
    const reason = fixed('rule 1 has a list with an item that is not text');
    expect(
      refusal(() => deriveIdmAccessRules(entity(rule({ roles: ['a', 5] }))))
    ).toBe(reason);
    expect(
      refusal(() => deriveIdmAccessRules(entity(rule({ roles: [['a']] }))))
    ).toBe(reason);
    const sparse = ['a'];
    sparse.length = 3;
    expect(
      refusal(() => deriveIdmAccessRules(entity(rule({ roles: sparse }))))
    ).toBe(reason);
  });

  it('refuses a hole in a list of text, and never reads what a polluted prototype puts into it', async () => {
    const reason = fixed('rule 1 has a list with an item that is not text');
    const holed = () => {
      const list = ['a', 'b', 'c'];
      delete list[1];
      return list;
    };
    // the hole is refused as it is
    expect(
      refusal(() => deriveIdmAccessRules(entity(rule({ roles: holed() }))))
    ).toBe(reason);
    // and it is refused when a prototype has text at that index: an item that is not the answer's own is no item
    await withPollutedPrototypes(
      { '1': 'internal/role/polluted' },
      async () => {
        for (const member of ['roles', 'methods', 'actions', 'excludePatterns'])
          expect(
            refusal(() =>
              deriveIdmAccessRules(entity(rule({ [member]: holed() })))
            )
          ).toBe(reason);
      }
    );
  });

  it('refuses a text or an item that is longer than it reads, and a list that is longer', () => {
    const long = 'x'.repeat(IDM_ACCESS_MAX_TEXT + 1);
    const text = fixed(
      `rule 1 has a text longer than ${IDM_ACCESS_MAX_TEXT} characters`
    );
    for (const bad of [
      { pattern: long },
      { roles: long },
      { methods: [long] },
      { actions: long },
      { servlet: long },
      { excludePatterns: long },
    ])
      expect(refusal(() => deriveIdmAccessRules(entity(rule(bad))))).toBe(text);
    expect(
      refusal(() =>
        deriveIdmAccessRules(
          entity(rule({ roles: Array.from({ length: 1001 }, () => 'r') }))
        )
      )
    ).toBe(fixed('rule 1 has a list of more than 1000 items'));
  });

  it('refuses a servlet and a custom script that are not text', () => {
    expect(
      refusal(() => deriveIdmAccessRules(entity(rule({ servlet: 5 }))))
    ).toBe(fixed('rule 1 has a servlet that is not text'));
    for (const bad of [5, true, { a: 1 }, ['a']])
      expect(
        refusal(() => deriveIdmAccessRules(entity(rule({ customAuthz: bad }))))
      ).toBe(fixed('rule 1 has a custom authorisation that is not text'));
  });

  it('refuses a list of rules with a hole', () => {
    const sparse = [rule()];
    sparse.length = 2;
    expect(refusal(() => deriveIdmAccessRules({ configs: sparse }))).toBe(
      fixed('rule 2 is missing from the list')
    );
  });

  it('refuses what cannot be copied as data, and never lets the error of the data out', () => {
    const unreadable = fixed('the answer cannot be read');
    const revoked = Proxy.revocable({ configs: [] }, {});
    revoked.revoke();
    const trap = new Proxy(
      { configs: [rule()] },
      {
        get() {
          throw new FrodoError('the proxy of the tenant ran');
        },
        ownKeys() {
          throw new FrodoError('the proxy of the tenant ran');
        },
      }
    );
    const getterThrows = {
      get configs(): unknown {
        throw new FrodoError('the getter of the tenant ran');
      },
    };
    const ruleThrows = entity({
      get pattern(): unknown {
        throw new FrodoError('the getter of the tenant ran');
      },
    });
    for (const bad of [
      revoked.proxy,
      trap,
      new Proxy({ configs: [] }, {}),
      getterThrows,
      ruleThrows,
      entity(rule({ customAuthz: () => 'a function' })),
      entity(rule({ roles: Symbol('x') })),
      entity(new Proxy(rule(), {})),
    ])
      expect(refusal(() => deriveIdmAccessRules(bad))).toBe(unreadable);
  });

  it('reads a getter once, and the value that it gave then is the value that is used', () => {
    let reads = 0;
    const answer = {
      get configs() {
        reads++;
        return [
          rule({ pattern: reads === 1 ? 'policy/managed/*' : 'policy/*' }),
        ];
      },
    };
    expect(deriveIdmAccessRules(answer)).toMatchObject([
      { pattern: 'policy/managed/*' },
    ]);
    expect(reads).toBe(1);
    let patternReads = 0;
    const ruleWithGetter = {
      ...rule(),
      get pattern() {
        patternReads++;
        return patternReads === 1 ? 'policy/managed/*' : 'policy/*';
      },
    };
    expect(deriveIdmAccessRules(entity(ruleWithGetter))).toMatchObject([
      { pattern: 'policy/managed/*' },
    ]);
    expect(patternReads).toBe(1);
  });

  it('reads only the members that an object has itself, whatever a polluted prototype says', async () => {
    await withPollutedPrototypes(
      {
        pattern: 'policy/*',
        configs: [rule()],
        roles: 'internal/role/polluted',
        methods: 'read,action',
        actions: '*',
        customAuthz: 'a polluted script',
        servlet: 'polluted',
        excludePatterns: 'polluted',
      },
      async () => {
        // no rule of its own: a prototype gives the answer no list of rules
        expect(refusal(() => deriveIdmAccessRules({}))).toBe(
          fixed('the answer holds no list of rules')
        );
        // a rule with no pattern of its own has none, whatever a prototype says
        expect(refusal(() => deriveIdmAccessRules(entity({})))).toBe(
          fixed('rule 1 has no pattern')
        );
        // a rule of its own members reads none of the others from a prototype
        const [record] = deriveIdmAccessRules(entity({ pattern: 'a' }));
        expect(record).toEqual({
          _id: '["a",[],[],[],"",[]]',
          pattern: 'a',
          roles: [],
          methods: [],
          actions: [],
          hasCustomAuthz: false,
        });
      }
    );
  });

  it('holds no value of the answer in any sentence', () => {
    const marker = 'MARKER-VALUE-OF-THE-ANSWER';
    const bad = [
      marker,
      { configs: marker },
      entity(marker),
      entity({ pattern: 5, roles: marker }),
      entity(rule({ roles: [marker, 5] })),
      entity(rule({ servlet: { marker } })),
      entity(rule({ pattern: marker.repeat(IDM_ACCESS_MAX_TEXT) })),
      entity(rule({ customAuthz: { marker } })),
    ];
    for (const answer of bad)
      expect(refusal(() => deriveIdmAccessRules(answer))).not.toContain(marker);
  });
});

describe('the source', () => {
  const answer = entity(rule(), rule({ roles: PROVISIONING }));
  const readerOf = (result: unknown) =>
    jest.fn(async () => result) as unknown as jest.MockedFunction<
      typeof readConfigEntity
    >;
  const stateOf = (deploymentType?: string, realm?: string): State =>
    StateImpl({
      ...(deploymentType === undefined ? {} : { deploymentType }),
      ...(realm === undefined ? {} : { realm }),
      host: 'https://openam-matrix.example.com/am',
    });

  it.each(['cloud', 'forgeops'])(
    'reads the entity access once on a %s deployment and derives the rules',
    async (deployment) => {
      const state = stateOf(deployment, 'alpha');
      const reader = readerOf(answer);
      const rules = await readIdmAccessSecuritySource({ state }, reader);
      expect(reader).toHaveBeenCalledTimes(1);
      expect(reader).toHaveBeenCalledWith({ entityId: 'access', state });
      expect(rules).toEqual(deriveIdmAccessRules(answer));
    }
  );

  it('reads a deployment that does not say what it is as Cloud, as a scan does', async () => {
    const reader = readerOf(answer);
    await readIdmAccessSecuritySource({ state: stateOf() }, reader);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it('is not applicable on a Classic deployment, with the one sentence, and no request is made', async () => {
    const reader = readerOf(answer);
    const failure = await readIdmAccessSecuritySource(
      { state: stateOf('classic', 'alpha') },
      reader
    ).then(
      () => undefined,
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(SecuritySourceNotApplicableError);
    expect((failure as Error).message).toBe(IDM_ACCESS_NOT_ON_CLASSIC);
    expect(IDM_ACCESS_NOT_ON_CLASSIC).toBe(
      'Identity Management configuration is not read on a Classic deployment'
    );
    expect(reader).not.toHaveBeenCalled();
  });

  it('is unreadable, never not applicable, when the deployment is not one that is known or cannot be named', async () => {
    const reader = readerOf(answer);
    const unknown = await readIdmAccessSecuritySource(
      { state: stateOf('weird') },
      reader
    ).catch((error: unknown) => error);
    expect(unknown).toBeInstanceOf(FrodoError);
    expect(unknown).not.toBeInstanceOf(SecuritySourceNotApplicableError);
    expect((unknown as Error).message).toBe(
      `${PREFIX}: the deployment is not one that is known`
    );
    const mute = {
      getDeploymentType() {
        throw new Error('no deployment');
      },
    } as unknown as State;
    const cannot = await readIdmAccessSecuritySource(
      { state: mute },
      reader
    ).catch((error: unknown) => error);
    expect(cannot).toBeInstanceOf(FrodoError);
    expect(cannot).not.toBeInstanceOf(SecuritySourceNotApplicableError);
    expect((cannot as Error).message).toBe(
      `${PREFIX}: the deployment cannot be named`
    );
    expect(reader).not.toHaveBeenCalled();
  });

  const refused = (status: number, code?: string) => {
    const cause = Object.assign(new Error('Request failed'), {
      response: { status, data: { message: 'MARKER-BODY-OF-THE-ANSWER' } },
    });
    const error = new FrodoError('Error reading config entity access', cause);
    return code ? Object.assign(error, { code }) : error;
  };

  it.each([
    ['the root realm of a Cloud deployment', 'cloud', '/'],
    ['a realm of a Cloud deployment', 'cloud', 'alpha'],
    ['a Cloud deployment that names no realm', 'cloud', undefined],
    ['a ForgeOps deployment', 'forgeops', '/'],
    ['a ForgeOps realm', 'forgeops', 'alpha'],
  ])(
    'reads a 403 in %s as an unreadable source, and never as a source that is not applicable',
    async (_where, deployment, realm) => {
      const failure = await readIdmAccessSecuritySource(
        { state: stateOf(deployment, realm) },
        jest.fn(async () => {
          throw refused(403);
        }) as unknown as typeof readConfigEntity
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(FrodoError);
      expect(failure).not.toBeInstanceOf(SecuritySourceNotApplicableError);
      expect((failure as Error).message).toBe(`${PREFIX} (HTTP 403)`);
      expect((failure as Error).message).not.toContain('MARKER');
    }
  );

  it('reads the code that the platform uses for a refusal as unreadable too', async () => {
    const failure = await readIdmAccessSecuritySource(
      { state: stateOf('cloud', '/') },
      jest.fn(async () => {
        throw refused(400, 'OPERATION_NOT_AVAILABLE');
      }) as unknown as typeof readConfigEntity
    ).catch((error: unknown) => error);
    expect(failure).not.toBeInstanceOf(SecuritySourceNotApplicableError);
    expect((failure as Error).message).toContain(PREFIX);
  });

  it.each([404, 500, 502])(
    'reads a %i as an unreadable source',
    async (status) => {
      const failure = await readIdmAccessSecuritySource(
        { state: stateOf('cloud', '/') },
        jest.fn(async () => {
          throw refused(status);
        }) as unknown as typeof readConfigEntity
      ).catch((error: unknown) => error);
      expect(failure).not.toBeInstanceOf(SecuritySourceNotApplicableError);
      expect((failure as Error).message).toBe(`${PREFIX} (HTTP ${status})`);
    }
  );

  it('gives the raw answer of the read as it came, and derives from it only in the source', async () => {
    const raw = entity(rule({ customAuthz: 'MARKER-A-SCRIPT' }));
    const reader = readerOf(raw);
    await expect(
      readIdmAccessEntity({ state: stateOf('cloud') }, reader)
    ).resolves.toBe(raw);
    const derived = await readIdmAccessSecuritySource(
      { state: stateOf('cloud') },
      reader
    );
    expect(JSON.stringify(derived)).not.toContain('MARKER-A-SCRIPT');
  });

  it('refuses an answer that is not an access configuration as an unreadable source', async () => {
    const failure = await readIdmAccessSecuritySource(
      { state: stateOf('cloud') },
      readerOf({ _id: 'access', configs: 'x' })
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(FrodoError);
    expect((failure as Error).message).toBe(
      `${PREFIX}: the answer holds no list of rules`
    );
  });

  it('does not read the entity through a polluted prototype or a polluted answer', async () => {
    await withPollutedObjects(
      [Object.prototype],
      { configs: [rule()] },
      async () => {
        const failure = await readIdmAccessSecuritySource(
          { state: stateOf('cloud') },
          readerOf({ _id: 'access' })
        ).catch((error: unknown) => error);
        expect((failure as Error).message).toBe(
          `${PREFIX}: the answer holds no list of rules`
        );
      }
    );
  });
});
