/**
 * Run tests
 *
 *        npm run test:only Writers.unit
 *
 * The list of writes that the library may make for a security finding. No
 * writer exists yet, no request is made, and no tenant is needed.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../../shared/State';
import { NEWEST_VERSION } from '../../../test/utils/SecurityCatalogueKit';
import { withPollutedPrototype } from '../../../test/utils/SecurityLoopbackKit';
import { BUILTIN_SECURITY_CATALOGUE } from '../Catalogue';
import { SAFE_SECURITY_PATHS } from '../Safety';
import { planMitigation, scanSecurity } from '../SecurityOps';
import type {
  SecurityResolvedWrite,
  SecuritySourceName,
} from '../SecurityTypes';
import {
  ALLOWED_SECURITY_WRITES,
  securityCheckProblem,
  securityLevelProblem,
  securityRevertProblem,
  securityWritesProblem,
  type SecurityAllowedWrite,
} from './index';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const CHECK = 'authn.tree-cookie-not-httponly';
const PATH = 'trees.authenticationTreeCookieHttpOnly';

/** The whole list: the cookie flag, level 1, level 2 and the hard stop of the three journey checks, lockout, PKCE and the access token signatures. */
const LIST = [
  { check: CHECK, path: PATH, from: false, to: true },
  ...[
    'journey.session-not-gated',
    'journey.gate-outcome-reaches-success',
    'journey.session-not-gated-no-subject',
  ].flatMap((check) => [
    { check, path: 'innerTreeOnly', from: false, to: true },
    { check, path: 'noSession', from: false, to: true },
    { check, path: 'enabled', from: true, to: false },
  ]),
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.loginFailureLockoutMode',
    from: false,
    to: true,
  },
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.loginFailureCount',
    from: 5,
    to: 10,
  },
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.storeInvalidAttemptsInDataStore',
    from: false,
    to: true,
  },
  {
    check: 'authn.lockout-disabled',
    path: 'accountlockout.loginFailureDuration',
    from: 300,
    to: 1440,
  },
  {
    check: 'oauth2.pkce-not-enforced',
    path: 'advancedOAuth2Config.codeVerifierEnforced',
    from: 'false',
    to: 'true',
  },
  ...[
    ...['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'],
    ...['ES256', 'ES384', 'ES512', 'EdDSA', 'EDDSA'],
  ].map((from) => ({
    check: 'oauth2.access-token-signing-quantum-vulnerable',
    path: 'advancedOAuth2Config.tokenSigningAlgorithm',
    from,
    to: 'HS256',
  })),
];

const NOT_CUSTOM =
  'A check of a customer layer is never written by the library';
const NOT_LISTED =
  'The check is not on the list of checks that the library may write';
const NO_WRITE = 'There is no write to make';
const NOT_ALLOWED =
  'A write is not on the list of writes that the library may make';

const set = (path: string, from: unknown, to: unknown) =>
  ({ op: 'set', path, from, to, writes: true }) as SecurityResolvedWrite;
const assertion = {
  op: 'assert',
  that: { path: PATH, op: 'eq', value: true },
  writes: false,
} as SecurityResolvedWrite;
const problem = (
  writes: SecurityResolvedWrite[],
  check = CHECK,
  origin: 'frodo' | 'custom' | undefined = 'frodo'
) => securityWritesProblem({ check, origin, writes });

describe('the list of writes', () => {
  it('has the rows that have been reviewed', () => {
    expect(ALLOWED_SECURITY_WRITES).toEqual(LIST);
  });

  it('names a bundled guarded and reversible check, and a path that the source may show', () => {
    for (const row of ALLOWED_SECURITY_WRITES) {
      const check = BUILTIN_SECURITY_CATALOGUE.checks.find(
        (item) => item.id === row.check
      );
      expect(check).toBeDefined();
      expect(check?.mitigation[0].strategy).toBe('assisted');
      expect(check?.mitigation[0].reversible).toBe(true);
      expect(check?.origin ?? 'frodo').toBe('frodo');
      expect(SAFE_SECURITY_PATHS[check!.read].has(row.path)).toBe(true);
      const kinds = check?.mitigation[0].preconditions?.map(
        (item) => item.kind
      );
      expect(kinds?.length).toBeGreaterThan(0);
      expect(kinds?.every((kind) => kind === 'confirm')).toBe(true);
    }
  });

  it('has no row that names a source', () => {
    for (const row of ALLOWED_SECURITY_WRITES)
      expect(Object.keys(row).sort()).toEqual(['check', 'from', 'path', 'to']);
  });
});

describe('the writes of a plan against the list', () => {
  it('allows the one write of the row, with its assertion', () => {
    expect(problem([set(PATH, false, true), assertion])).toBeNull();
    expect(problem([set(PATH, false, true)])).toBeNull();
  });

  it('allows the writes of the plan that the library makes for the bundled check', async () => {
    const readSource = jest.fn((name: SecuritySourceName) => {
      if (name !== 'authn-settings') throw new Error(`unexpected ${name}`);
      return { trees: { authenticationTreeCookieHttpOnly: false } };
    });
    const { findings } = await scanSecurity({
      state,
      realm: 'alpha',
      versions,
      checks: [CHECK],
      readSource,
    });
    const [plan] = await planMitigation({
      state,
      findings,
      versions,
      readSource,
    });
    expect(plan.status).toBe('ready');
    expect(problem(plan.writes)).toBeNull();
  });

  it.each([
    ['another check of the same source', 'authn.demo-key-alias'],
    ['a check that is not bundled', 'xx.tree-cookie'],
    ['an empty check id', ''],
  ])('refuses %s', (_name, check) => {
    expect(problem([set(PATH, false, true)], check)).toBe(NOT_LISTED);
  });

  it('refuses a check whose origin is custom, even with the id and the write of the row', () => {
    expect(problem([set(PATH, false, true)], CHECK, 'custom')).toBe(NOT_CUSTOM);
  });

  it('refuses a check whose origin is not given, even with the id and the write of the row', () => {
    expect(
      securityWritesProblem({
        check: CHECK,
        origin: undefined,
        writes: [set(PATH, false, true)],
      })
    ).toBe(NOT_CUSTOM);
  });

  it('refuses a check of a customer layer before it looks at the list', () => {
    expect(problem([set(PATH, false, true)], 'xx.other', 'custom')).toBe(
      NOT_CUSTOM
    );
  });

  it.each([
    [
      'another path of the same source',
      [set('accountlockout.loginFailureCount', false, true)],
    ],
    ['another path of the same object', [set('trees.other', false, true)]],
    ['a path that is a prefix', [set('trees', false, true)]],
    ['a path that is longer', [set(`${PATH}.x`, false, true)]],
    ['the same path with another value', [set(PATH, false, 'yes')]],
    ['the same path written to false', [set(PATH, true, false)]],
    ['the same path with another old value', [set(PATH, true, true)]],
    ['the same path from nothing', [set(PATH, undefined, true)]],
    ['the same path from null', [set(PATH, null, true)]],
    ['the same path written to a list', [set(PATH, false, [true])]],
    ...[0, '', '0', [], 'false', null].map((from) => [
      `the same path from ${JSON.stringify(from)}, which is not false`,
      [set(PATH, from, true)],
    ]),
    ...[1, '1', 'true', ['true'], [1], {}].map((to) => [
      `the same path to ${JSON.stringify(to)}, which is not true`,
      [set(PATH, false, to)],
    ]),
    [
      'the right write and a second one',
      [set(PATH, false, true), set('security.keyAlias', 'a', 'b')],
    ],
    [
      'the right write twice, then another path',
      [
        set(PATH, false, true),
        set(PATH, false, true),
        set('accountlockout.loginFailureCount', 0, 5),
      ],
    ],
  ] as [string, SecurityResolvedWrite[]][])('refuses %s', (_name, writes) => {
    expect(problem(writes)).toBe(NOT_ALLOWED);
  });

  it.each(['remove-values', 'add-element', 'set-in-element'] as const)(
    'refuses the operation %s, even with the path and the two values of the row',
    (op) => {
      const write = {
        op,
        path: PATH,
        from: false,
        to: true,
        writes: true,
      } as SecurityResolvedWrite;
      expect(problem([write])).toBe(NOT_ALLOWED);
      expect(problem([{ ...write, op: 'set' }])).toBeNull();
    }
  );

  it.each([
    ['a list', { list: 'trees' }],
    ['an index', { index: 0 }],
    ['a list and an index', { list: 'trees', index: 0 }],
  ])(
    'refuses a set that carries %s, with the path and the values of the row',
    (_name, address) => {
      expect(problem([{ ...set(PATH, false, true), ...address }])).toBe(
        NOT_ALLOWED
      );
    }
  );

  it.each([
    ['no step', []],
    ['an assertion only', [assertion]],
  ])('refuses a plan with %s to make', (_name, writes) => {
    expect(problem(writes)).toBe(NO_WRITE);
  });

  it('refuses a write that was written for no change, and never names a path or a value', () => {
    const secret = 'placeholder-secret-value-0011';
    const answer = problem([set(secret, secret, `${secret}-next`)]);
    expect(answer).toBe(NOT_ALLOWED);
    expect(answer).not.toContain(secret);
  });
});

describe('a level of a check that is on the list', () => {
  const NOT_SHOWN_LEVEL = 'This level has not been shown to work yet';
  const check = 'journey.session-not-gated';

  it.each<[string, (string | undefined)[], unknown]>([
    ['a property with a row', ['innerTreeOnly'], null],
    ['two properties with rows', ['innerTreeOnly', 'enabled'], null],
    ['no write at all, as a level done by hand has', [], null],
    ['a property with no row', ['description'], NOT_SHOWN_LEVEL],
    [
      'a property with a row and one with none',
      ['enabled', 'description'],
      NOT_SHOWN_LEVEL,
    ],
    ['a step that names no property', [undefined], NOT_SHOWN_LEVEL],
    ['a property of another check', [PATH], NOT_SHOWN_LEVEL],
  ])('is judged by what it writes: %s', (_what, paths, answer) => {
    expect(securityLevelProblem({ check, paths })).toBe(answer);
  });

  it('is judged by the list that a test gives in place of the list of the library', () => {
    expect(
      securityLevelProblem({
        check,
        paths: ['description'],
        allowed: [{ check, path: 'description', from: 'a', to: 'b' }],
      })
    ).toBeNull();
  });
});

describe('rows of one check that name different types of deployment', () => {
  const NOT_SHOWN =
    'The change has not been shown to work on this type of deployment';
  const OTHER = 'trees.authenticationTreeCookieMaxAge';
  // one write is shown on Classic too, the other on a Cloud tenant only
  const allowed: SecurityAllowedWrite[] = [
    {
      check: CHECK,
      path: PATH,
      from: false,
      to: true,
      deployments: ['cloud', 'classic'],
    },
    { check: CHECK, path: OTHER, from: 20, to: 5 },
  ];
  const shown = set(PATH, false, true);
  const cloudOnly = set(OTHER, 20, 5);

  it.each<[string, SecurityResolvedWrite[], 'cloud' | 'classic', unknown]>([
    ['the write whose row names Classic', [shown], 'classic', null],
    ['the write whose row is Cloud only', [cloudOnly], 'classic', NOT_SHOWN],
    ['both together', [shown, cloudOnly], 'classic', NOT_SHOWN],
    ['both together on a Cloud tenant', [shown, cloudOnly], 'cloud', null],
  ])(
    'judges a plan write by write, not by the check: %s',
    (_what, writes, deployment, answer) => {
      expect(
        securityWritesProblem({
          check: CHECK,
          origin: 'frodo',
          writes,
          deployment,
          allowed,
        })
      ).toBe(answer);
    }
  );

  it('judges a revert change by change in the same way', () => {
    const revert = (path: string, from: unknown, to: unknown) =>
      securityRevertProblem({
        check: CHECK,
        origin: 'frodo',
        changes: [{ path, from, to }],
        deployment: 'classic',
        allowed,
      });
    expect(revert(PATH, false, true)).toBeNull();
    expect(revert(OTHER, 20, 5)).toBe(NOT_SHOWN);
  });
});

describe('the list cannot be changed while the library runs', () => {
  it('is frozen, with its rows', () => {
    expect(Object.isFrozen(ALLOWED_SECURITY_WRITES)).toBe(true);
    for (const row of ALLOWED_SECURITY_WRITES)
      expect(Object.isFrozen(row)).toBe(true);
  });

  it('refuses a row that is added, and a row that is changed', () => {
    expect(() =>
      (ALLOWED_SECURITY_WRITES as SecurityAllowedWrite[]).push({
        check: CHECK,
        path: 'trees.other',
        from: 1,
        to: 2,
      })
    ).toThrow(TypeError);
    expect(() => {
      (ALLOWED_SECURITY_WRITES[0] as SecurityAllowedWrite).to = false;
    }).toThrow(TypeError);
    expect(ALLOWED_SECURITY_WRITES).toEqual(LIST);
  });
});

describe('a polluted Object.prototype', () => {
  const OTHER = 'authn.demo-key-alias';
  const OTHER_PATH = 'security.keyAlias';
  const row = { check: OTHER, path: OTHER_PATH, from: false, to: true };

  it('does not put a row on the list: a call that names no list is made against the list of the library', async () => {
    await withPollutedPrototype(
      { allowed: [...ALLOWED_SECURITY_WRITES, row] },
      async () => {
        expect(securityCheckProblem({ check: OTHER, origin: 'frodo' })).toBe(
          NOT_LISTED
        );
        expect(
          securityWritesProblem({
            check: OTHER,
            origin: 'frodo',
            writes: [set(OTHER_PATH, false, true)],
          })
        ).toBe(NOT_LISTED);
        expect(
          securityRevertProblem({
            check: OTHER,
            origin: 'frodo',
            changes: [{ path: OTHER_PATH, from: false, to: true }],
          })
        ).toBe(
          'The check of this entry is not on the list of checks that the library may write'
        );
        // and the row of the library is still the one row
        expect(problem([set(PATH, false, true)])).toBeNull();
      }
    );
  });

  it('does not take a list away either: an own list is the list', async () => {
    await withPollutedPrototype({ allowed: [] }, async () => {
      expect(problem([set(PATH, false, true)])).toBeNull();
    });
    expect(
      securityCheckProblem({
        check: OTHER,
        origin: 'frodo',
        allowed: [...ALLOWED_SECURITY_WRITES, row],
      })
    ).toBeNull();
  });
});

describe('the changes of a journal entry that the library may revert', () => {
  const NOT_REVERTED_CUSTOM =
    'A check of a customer layer is never reverted by the library';
  const NOT_REVERTED_LISTED =
    'The check of this entry is not on the list of checks that the library may write';
  const NO_CHANGE = 'There is no change to revert';
  const NOT_A_ROW =
    'A change of this entry is not a write that is on the list of writes that the library may make';
  const change = (path: string, from: unknown, to: unknown) => ({
    path,
    from,
    to,
  });
  const revert = (
    changes: { path: string; from: unknown; to: unknown }[],
    check = CHECK,
    origin: 'frodo' | 'custom' | undefined = 'frodo'
  ) => securityRevertProblem({ check, origin, changes });

  it('is the change of a row, as it was written', () => {
    expect(revert([change(PATH, false, true)])).toBeNull();
    expect(
      revert([change(PATH, false, true), change(PATH, false, true)])
    ).toBeNull();
  });

  it('refuses an entry of a check of a customer layer, or of no known origin, before the list', () => {
    expect(revert([change(PATH, false, true)], CHECK, 'custom')).toBe(
      NOT_REVERTED_CUSTOM
    );
    expect(
      securityRevertProblem({
        check: CHECK,
        origin: undefined,
        changes: [change(PATH, false, true)],
      })
    ).toBe(NOT_REVERTED_CUSTOM);
    expect(revert([change(PATH, false, true)], 'xx.other', 'custom')).toBe(
      NOT_REVERTED_CUSTOM
    );
  });

  it.each([
    ['another check', 'authn.demo-key-alias'],
    ['a check that does not exist', 'xx.nothing'],
    ['the id of the check in another case', CHECK.toUpperCase()],
    ['the id of the check with a space', `${CHECK} `],
  ])(
    'refuses an entry of %s, with the path and the values of the row',
    (_name, check) => {
      expect(revert([change(PATH, false, true)], check)).toBe(
        NOT_REVERTED_LISTED
      );
    }
  );

  it.each([
    [
      'another path of the same source',
      [change('security.keyAlias', false, true)],
    ],
    ['another path of the same object', [change('trees.other', false, true)]],
    ['a path that is a prefix', [change('trees', false, true)]],
    ['a path that is longer', [change(`${PATH}.x`, false, true)]],
    [
      'the old value of the row written back to something else',
      [change(PATH, false, 'attacker')],
    ],
    ['another old value', [change(PATH, 'attacker', true)]],
    ['the row turned round', [change(PATH, true, false)]],
    ['the same value twice', [change(PATH, true, true)]],
    ['values that are only loosely the same', [change(PATH, 0, 1)]],
    ['values of another type', [change(PATH, '', 'true')]],
    ['no old value', [{ path: PATH, to: true } as never]],
    ['no path', [{ from: false, to: true } as never]],
    [
      'the change of the row and a second one',
      [change(PATH, false, true), change('security.keyAlias', 'a', 'b')],
    ],
    [
      'a second change first',
      [change('security.keyAlias', 'a', 'b'), change(PATH, false, true)],
    ],
  ])('refuses an entry with %s', (_name, changes) => {
    expect(revert(changes)).toBe(NOT_A_ROW);
  });

  it('refuses an entry with no change', () => {
    expect(revert([])).toBe(NO_CHANGE);
  });

  it('never names a check, a path or a value in a refusal', () => {
    const secret = 'placeholder-secret-value-0012';
    for (const answer of [
      revert([change(secret, secret, `${secret}-next`)]),
      revert([change(PATH, false, true)], secret),
      revert([change(PATH, false, true)], secret, 'custom'),
    ])
      expect(answer).not.toContain(secret);
  });
});
