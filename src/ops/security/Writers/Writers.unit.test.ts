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
import { BUILTIN_SECURITY_CATALOGUE } from '../Catalogue';
import { SAFE_SECURITY_PATHS } from '../Safety';
import { planMitigation, scanSecurity } from '../SecurityOps';
import type {
  SecurityResolvedWrite,
  SecuritySourceName,
} from '../SecurityTypes';
import { ALLOWED_SECURITY_WRITES, securityWritesProblem } from './index';

const versions = { lib: NEWEST_VERSION };
const state = StateImpl({
  deploymentType: 'cloud',
  host: 'https://example.invalid/am',
  realm: 'alpha',
});
const CHECK = 'authn.tree-cookie-not-httponly';
const PATH = 'trees.authenticationTreeCookieHttpOnly';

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
  it('has one row: the tree cookie flag, false to true', () => {
    expect(ALLOWED_SECURITY_WRITES).toEqual([
      { check: CHECK, path: PATH, from: false, to: true },
    ]);
  });

  it('names a bundled guarded and reversible check, and a path that the source may show', () => {
    for (const row of ALLOWED_SECURITY_WRITES) {
      const check = BUILTIN_SECURITY_CATALOGUE.checks.find(
        (item) => item.id === row.check
      );
      expect(check).toBeDefined();
      expect(check?.mitigation.strategy).toBe('guarded');
      expect(check?.mitigation.reversible).toBe(true);
      expect(check?.origin ?? 'frodo').toBe('frodo');
      expect(SAFE_SECURITY_PATHS[check!.read].has(row.path)).toBe(true);
      expect(check?.mitigation.preconditions?.map((item) => item.kind)).toEqual(
        ['confirm']
      );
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
    ['another check of the same source', 'authn.lockout-disabled'],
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
  ])('refuses %s', (_name, writes) => {
    expect(problem(writes)).toBe(NOT_ALLOWED);
  });

  it.each([
    ['remove-values', { op: 'remove-values' as const, from: [1], to: [] }],
    [
      'add-element',
      { op: 'add-element' as const, path: 'trees', from: null, to: {} },
    ],
    [
      'set-in-element',
      {
        op: 'set-in-element' as const,
        list: 'trees',
        index: 0,
        from: false,
        to: true,
      },
    ],
  ])('refuses an operation that is %s', (_name, change) => {
    const write = {
      path: PATH,
      writes: true,
      ...change,
    } as SecurityResolvedWrite;
    expect(problem([write])).toBe(NOT_ALLOWED);
  });

  it('refuses a set that addresses an element of a list', () => {
    expect(
      problem([
        {
          ...set(PATH, false, true),
          list: 'trees',
          index: 0,
        } as SecurityResolvedWrite,
      ])
    ).toBe(NOT_ALLOWED);
  });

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
