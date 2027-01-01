/**
 * Run tests
 *
 *        npm run test:only Locate.unit
 *
 * The search for a finding by its id: the reading of the id, what is refused
 * before anything is read, the lists that are read and the pairs that are worked
 * out, and what the search does with an answer that is not what it asked for.
 * The listers and the reader of the realms are injected, so no tenant and no
 * recording is needed. That the search finds what a scan made (every golden
 * case, the two pinned ids, a collision, random subjects) is `Locate.roundtrip`.
 */
import { jest } from '@jest/globals';
import StateImpl from '../../shared/State';
import { NEWEST_VERSION } from '../../test/utils/SecurityCatalogueKit';
import { loadSecurityCatalogue } from './Catalogue';
import policyJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  securityFindingDigest,
  securityFindingShortId,
  SecuritySourceNotApplicableError,
} from './Evaluate';
import {
  createSecuritySubjectHold,
  createSecuritySubjectListers,
  locateSecurityFinding,
  parseSecurityFindingId,
  type LocateSecurityFindingDependencies,
  type SecurityLocateResult,
  type SecuritySubjectLister,
  type SecuritySubjectReaders,
} from './Locate';
import type { SecurityCheck } from './SecurityTypes';

const policy = policyJson as Record<string, unknown>;
const loaded = loadSecurityCatalogue({
  policy,
  versions: { lib: NEWEST_VERSION },
});
const checks = loaded.checks;
const byId = (id: string): SecurityCheck =>
  checks.find((check) => check.id === id) as SecurityCheck;

/** The digest that a finding of a check on a subject has, made by the function that the scan makes it with. */
const digestOf = (check: SecurityCheck, subjectId: string, realm = '/alpha') =>
  securityFindingDigest({
    component: 'am',
    check: check.id,
    realm,
    subjectType: check.subject.type,
    subjectId,
  });
/** The id that a scan prints for it, when nothing collides. */
const idOf = (check: SecurityCheck, subjectId: string, realm = '/alpha') =>
  securityFindingShortId(check.family, digestOf(check, subjectId, realm));

/** A proxy that was revoked: every use of it throws. */
function revokedProxy(): object {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
}

const journeyCheck = byId('journey.session-not-gated');
const clientCheck = byId('oauth2.client.implicit-grant');

/** The listers of both list sources, each a spy that answers its ids, and a reader of the realms. */
const dependencies = (
  ids: {
    journeys?: unknown;
    clients?: unknown;
    realms?: unknown;
  } = {}
) => {
  const journeys = jest.fn<SecuritySubjectLister>(async () => ({
    ids: (ids.journeys ?? []) as string[],
  }));
  const clients = jest.fn<SecuritySubjectLister>(async () => ({
    ids: (ids.clients ?? []) as string[],
  }));
  const readRealms = jest.fn(
    async () => (ids.realms ?? ['/alpha']) as string[]
  );
  return {
    journeys,
    clients,
    readRealms,
    dependencies: {
      listers: { journeys, 'oauth2-clients': clients },
      readRealms,
    } as LocateSecurityFindingDependencies,
  };
};

const locate = (
  id: unknown,
  rest: Partial<Parameters<typeof locateSecurityFinding>[0]> = {},
  deps: LocateSecurityFindingDependencies = {}
): Promise<SecurityLocateResult> =>
  locateSecurityFinding(
    {
      id: id as string,
      realm: 'alpha',
      checks,
      policy,
      deployment: 'cloud',
      ...rest,
    },
    deps
  );

describe('reading a finding id', () => {
  it.each([
    [
      'the short form that a scan prints',
      'SEC-ATH-5A9D4C1D',
      'ATH',
      '5A9D4C1D',
    ],
    ['a longer form', 'SEC-JRN-0123456789AB', 'JRN', '0123456789AB'],
    ['nine digits', 'SEC-OA2-0123456789', 'OA2', '0123456789'],
    ['a family that has digits in it', 'SEC-X9Z-ABCDEF01', 'X9Z', 'ABCDEF01'],
    ['the whole digest', `SEC-PWD-${'0F'.repeat(32)}`, 'PWD', '0F'.repeat(32)],
  ])('takes %s', (_name, typed, family, digits) => {
    expect(parseSecurityFindingId(typed)).toEqual({ family, digits });
  });

  /** What is not an id, and why a person or a program might send it. */
  const NOT_IDS: Array<[string, unknown]> = [
    ['an empty text', ''],
    ['a number', 5],
    ['nothing', undefined],
    ['null', null],
    ['an object', {}],
    ['a list that holds an id', ['SEC-ATH-5A9D4C1D']],
    ['a String object', new String('SEC-ATH-5A9D4C1D')],
    ['a NUL character at the end', 'SEC-ATH-5A9D4C1D\u0000'],
    ['a NUL character inside', 'SEC-ATH-5A9D\u0000C1D'],
    ['a NUL character in the family', 'SEC-A\u0000H-5A9D4C1D'],
    ['a bell', 'SEC-ATH-5A9D4C1D\u0007'],
    ['a line feed at the end', 'SEC-ATH-5A9D4C1D\n'],
    ['a carriage return', 'SEC-ATH-5A9D4C1D\r'],
    ['an escape sequence in front', '\u001b[31mSEC-ATH-5A9D4C1D'],
    ['an escape sequence inside', 'SEC-ATH-\u001b[31m5A9D4C1D'],
    ['an escape sequence at the end', 'SEC-ATH-5A9D4C1D\u001b[2J'],
    ['lower case digits', 'SEC-ATH-5a9d4c1d'],
    ['a lower case family', 'SEC-ath-5A9D4C1D'],
    ['a lower case SEC', 'sec-ATH-5A9D4C1D'],
    ['white space in front', ' SEC-ATH-5A9D4C1D'],
    ['white space at the end', 'SEC-ATH-5A9D4C1D '],
    ['a tab', 'SEC-ATH-5A9D4C1D\t'],
    ['white space inside', 'SEC-ATH- 5A9D4C1D'],
    ['a no-break space', 'SEC-ATH-5A9D4C1D\u00a0'],
    ['seven digits', 'SEC-ATH-5A9D4C1'],
    ['no digits', 'SEC-ATH-'],
    ['sixty five digits', `SEC-ATH-${'A'.repeat(65)}`],
    ['a letter that is not a digit', 'SEC-ATH-5A9D4C1G'],
    ['a family of two characters', 'SEC-AT-5A9D4C1D'],
    ['a family of four characters', 'SEC-ATHX-5A9D4C1D'],
    ['a family that starts with a digit', 'SEC-1TH-5A9D4C1D'],
    ['no hyphen after the family', 'SEC-ATH5A9D4C1D'],
    ['two hyphens', 'SEC-ATH--5A9D4C1D'],
    ['a code that no check has', 'SEC-ATH-01-5A9D4C1D'],
    ['the family __proto__', 'SEC-__proto__-5A9D4C1D'],
    ['the family constructor', 'SEC-constructor-5A9D4C1D'],
    ['the family toString', 'SEC-toString-5A9D4C1D'],
    ['full width letters for SEC', '\uff33\uff25\uff23-ATH-5A9D4C1D'],
    ['a Cyrillic letter for the C of SEC', 'SE\u0421-ATH-5A9D4C1D'],
    ['a Cyrillic letter in the family', 'SEC-\u0410TH-5A9D4C1D'],
    ['a full width digit', 'SEC-ATH-\uff15A9D4C1D'],
    ['an Arabic-Indic digit', 'SEC-ATH-\u0665A9D4C1D'],
    ['a Greek letter for the B of a digit', 'SEC-ATH-\u03919D4C1D8'],
    ['a soft hyphen', 'SEC-ATH-5A9D4C\u00adD'],
    ['a text that is too long', `SEC-ATH-${'A'.repeat(10_000_000)}`],
  ];

  it.each(NOT_IDS)('refuses %s', (_name, typed) => {
    expect(parseSecurityFindingId(typed)).toBeUndefined();
  });

  it('accepts a whole digest and refuses one digit more, and stops at once at 73 characters', () => {
    const exec = jest.spyOn(RegExp.prototype, 'exec');
    try {
      expect(parseSecurityFindingId(`SEC-ATH-${'A'.repeat(64)}`)).toBeDefined();
      expect(exec).toHaveBeenCalledTimes(1);
      exec.mockClear();
      expect(
        parseSecurityFindingId(`SEC-ATH-${'A'.repeat(65)}`)
      ).toBeUndefined();
      expect(parseSecurityFindingId('S'.repeat(10_000))).toBeUndefined();
      // the pattern is never run on a text longer than an id can be
      expect(exec).not.toHaveBeenCalled();
    } finally {
      exec.mockRestore();
    }
  });

  it('is the same read for the id of every family that the catalogue has', () => {
    for (const check of checks)
      expect(parseSecurityFindingId(idOf(check, 'subject'))?.family).toBe(
        check.family
      );
  });
});

describe('what is refused before anything is read', () => {
  it.each(NOT_IDS_FOR_LOCATE())(
    'refuses %s, and never reaches a lister or the list of realms',
    async (_name, typed) => {
      const spies = dependencies({ journeys: ['bravo'] });
      const result = await locate(
        typed,
        { realm: undefined },
        spies.dependencies
      );
      expect(result.status).toBe('refused');
      expect(result.refusal?.reason).toBe('malformed');
      expect(result.candidates).toEqual([]);
      expect(result.read).toEqual([]);
      expect(result.complete).toBe(false);
      expect(spies.journeys).not.toHaveBeenCalled();
      expect(spies.clients).not.toHaveBeenCalled();
      expect(spies.readRealms).not.toHaveBeenCalled();
    }
  );

  it('says the same fixed sentence whatever was typed, and never repeats it', async () => {
    const marker = 'SECRETMARKER';
    const texts = new Set<string>();
    for (const typed of [
      `${marker}-\u001b[31m`,
      `SEC-ATH-${marker}`,
      `${marker}${'x'.repeat(10_000)}`,
    ]) {
      const result = await locate(typed);
      texts.add(result.refusal?.text as string);
      expect(result.refusal?.text).not.toContain(marker);
    }
    expect([...texts]).toHaveLength(1);
    expect([...texts][0]).toMatch(/^A finding id is SEC-/);
  });

  it('shows what was typed as bounded printable text, however long it was and whatever it held', async () => {
    const result = await locate(
      `SEC-ATH-\u001b[31m\u0000"\\${'\ud800'}\u202e${'z'.repeat(5_000_000)}`
    );
    expect(result.typed).toMatch(/^"[\x20-\x7e]*"$/);
    expect(result.typed.length).toBeLessThan(600);
    expect(result.typed).toContain('\\u{1b}[31m\\u{0}');
    expect(result.typed).toContain('\\u{22}');
    expect(result.typed).toContain('\\u{5c}');
    expect(result.typed).toContain('\\u{d800}');
    expect(result.typed).toContain('\\u{202e}');
    expect(result.typed.endsWith('..."')).toBe(true);
    expect((await locate('SEC-ATH-5A9D4C1D')).typed).toBe('"SEC-ATH-5A9D4C1D"');
    expect((await locate(42)).typed).toBe('(number)');
    expect((await locate(undefined)).typed).toBe('(undefined)');
    expect((await locate('x'.repeat(40))).typed).toBe(`"${'x'.repeat(40)}"`);
    expect((await locate('x'.repeat(41))).typed).toBe(`"${'x'.repeat(40)}..."`);
  });

  it('writes the control characters and the delete character as codes and the characters from the space to the tilde as they are', async () => {
    expect((await locate('\u001f \u007e\u007f')).typed).toBe(
      '"\\u{1f} ~\\u{7f}"'
    );
  });

  it.each([
    ['a family that no check has', 'SEC-ZZZ-0123ABCD', 'unknown-family'],
    [
      'a family that the catalogue has a name for and no check',
      'SEC-ADM-0123ABCD',
      'unknown-family',
    ],
    [
      'a family that is a word of the prototype',
      'SEC-CON-0123ABCD',
      'unknown-family',
    ],
  ])('refuses %s', async (_name, typed, reason) => {
    const spies = dependencies({ journeys: ['bravo'] });
    const result = await locate(typed, {}, spies.dependencies);
    expect(result.status).toBe('refused');
    expect(result.refusal?.reason).toBe(reason);
    expect(result.refusal?.text).toMatch(/No loaded check has the family/);
    expect(spies.journeys).not.toHaveBeenCalled();
    expect(spies.readRealms).not.toHaveBeenCalled();
  });

  it('does not take a check whose family is written in lower case for the family of the id', async () => {
    const lower = { ...journeyCheck, family: 'jrn' } as SecurityCheck;
    const spies = dependencies({ journeys: ['bravo'] });
    const result = await locate(
      idOf(journeyCheck, 'bravo'),
      { checks: [lower] },
      spies.dependencies
    );
    expect(result.refusal?.reason).toBe('unknown-family');
    expect(spies.journeys).not.toHaveBeenCalled();
  });

  it('refuses a family whose checks do not apply to the deployment, and one whose source has no component', async () => {
    const spies = dependencies({ journeys: ['bravo'] });
    const cloudOnly = checks.map((check) => ({
      ...check,
      applies: { deployments: ['cloud' as const] },
    }));
    const onClassic = await locate(
      idOf(journeyCheck, 'bravo'),
      { checks: cloudOnly, deployment: 'classic' },
      spies.dependencies
    );
    expect(onClassic.refusal?.reason).toBe('no-checks');
    expect(onClassic.refusal?.text).toMatch(
      /can be searched on this deployment/
    );
    const noSource = checks.map((check) => ({
      ...check,
      read: 'nowhere' as never,
    }));
    const result = await locate(
      idOf(journeyCheck, 'bravo'),
      { checks: noSource },
      spies.dependencies
    );
    expect(result.refusal?.reason).toBe('no-checks');
    expect(spies.journeys).not.toHaveBeenCalled();
    // and it is searched on the deployment that it applies to
    expect(
      (
        await locate(
          idOf(journeyCheck, 'bravo'),
          { checks: cloudOnly },
          spies.dependencies
        )
      ).status
    ).toBe('found');
    expect(spies.journeys).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a path that climbs', '../alpha'],
    ['a realm with a NUL character', 'al\u0000pha'],
    ['a realm with a space', 'al pha'],
    ['the word realms', '/alpha/realms/bravo'],
    ['a query', 'alpha?x=1'],
    ['dots only', '..'],
    ['an escape', 'alpha\u001b[31m'],
    ['a number', 5],
    ['null', null],
    ['a list', ['alpha']],
    ['an empty text', ''],
    ['an empty text in a String object', Object('')],
    ['an object', {}],
    ['a function', () => 'alpha'],
    ['a revoked proxy', revokedProxy()],
  ])(
    'refuses a realm that is %s, before anything is read',
    async (_name, realm) => {
      const spies = dependencies({ journeys: ['bravo'] });
      const result = await locate(
        idOf(journeyCheck, 'bravo'),
        { realm: realm as string },
        spies.dependencies
      );
      expect(result.status).toBe('refused');
      expect(result.refusal?.reason).toBe('realm');
      expect(result.refusal?.text).toBe('The realm is not the name of a realm');
      expect(spies.journeys).not.toHaveBeenCalled();
      expect(spies.readRealms).not.toHaveBeenCalled();
    }
  );

  it('refuses a search that needs a realm and has neither a realm nor a way to list them', async () => {
    const spies = dependencies({ journeys: ['bravo'] });
    const result = await locate(
      idOf(journeyCheck, 'bravo'),
      { realm: undefined },
      { listers: spies.dependencies.listers }
    );
    expect(result.refusal?.reason).toBe('no-realm');
    expect(result.refusal?.text).toBe(
      'No realm was given and the realms cannot be listed'
    );
    expect(spies.journeys).not.toHaveBeenCalled();
    const notAFunction = await locate(
      idOf(journeyCheck, 'bravo'),
      { realm: undefined },
      { ...spies.dependencies, readRealms: 'alpha' as never }
    );
    expect(notAFunction.refusal?.reason).toBe('no-realm');
  });
});

/** The ids of NOT_IDS that are text, for the tests that go through the whole search. */
function NOT_IDS_FOR_LOCATE(): Array<[string, unknown]> {
  return [
    ['a number', 5],
    ['an object', {}],
    ['a NUL character', 'SEC-JRN-5A9D4C1D\u0000'],
    ['an escape sequence', 'SEC-JRN-\u001b[31m5A9D4C1D'],
    ['lower case digits', 'SEC-JRN-5a9d4c1d'],
    ['seven digits', 'SEC-JRN-5A9D4C1'],
    ['white space', ' SEC-JRN-5A9D4C1D '],
    ['the family __proto__', 'SEC-__proto__-5A9D4C1D'],
    ['a look-alike of SEC', 'SE\u0421-JRN-5A9D4C1D'],
    ['a text of ten million characters', `SEC-JRN-${'A'.repeat(10_000_000)}`],
  ];
}

describe('a finding whose subject is made from the realm', () => {
  it('is found from the realm alone, without a lister, for the two ids that the library pins', async () => {
    const spies = dependencies();
    for (const [typed, check, type] of [
      ['SEC-ATH-5A9D4C1D', 'authn.lockout-disabled', 'authn-settings'],
      ['SEC-SES-B998955A', 'session.idle-timeout-long', 'session-service'],
    ]) {
      const result = await locate(typed, {}, spies.dependencies);
      expect(result.status).toBe('found');
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]).toMatchObject({
        check,
        component: 'am',
        realm: '/alpha',
        subjectType: type,
        subjectId: '/alpha',
        subjectIdShown: '/alpha',
        id: typed,
      });
      expect(result.candidates[0].longId).toBeUndefined();
      expect(result.candidates[0].digest).toMatch(/^[0-9A-F]{64}$/);
      expect(result.candidates[0].digest.startsWith(typed.slice(-8))).toBe(
        true
      );
      expect(result.read).toEqual([]);
      expect(result.complete).toBe(true);
    }
    expect(spies.journeys).not.toHaveBeenCalled();
    expect(spies.clients).not.toHaveBeenCalled();
    expect(spies.readRealms).not.toHaveBeenCalled();
  });

  it('works out one pair for each check of the family, and nothing else', async () => {
    const result = await locate('SEC-ATH-5A9D4C1D');
    expect(result.searched).toEqual({
      realms: ['/alpha'],
      checks: [
        'authn.lockout-disabled',
        'authn.lockout-ineffective',
        'authn.lockout-count-high',
        'authn.lockout-window-short',
        'authn.lockout-warning-enumeration',
        'authn.lockout-attempts-not-stored',
        'authn.lockout-custom-attribute-orphaned',
        'authn.tree-cookie-not-httponly',
        'authn.demo-key-alias',
      ],
      pairs: 9,
    });
    expect(result.unsearched).toEqual([]);
  });

  it('takes the realm in any spelling, and finds nothing in another realm', async () => {
    for (const realm of ['alpha', '/alpha', '/alpha/', ' alpha '])
      expect((await locate('SEC-ATH-5A9D4C1D', { realm })).status).toBe(
        'found'
      );
    const other = await locate('SEC-ATH-5A9D4C1D', { realm: 'bravo' });
    expect(other.status).toBe('not-found');
    expect(other.candidates).toEqual([]);
    expect(other.complete).toBe(true);
    expect(other.searched.realms).toEqual(['/bravo']);
    // the case of a realm is kept: the digest is made from it as it is
    expect((await locate('SEC-ATH-5A9D4C1D', { realm: 'Alpha' })).status).toBe(
      'not-found'
    );
  });

  it('makes the subject from the policy when the check says so', async () => {
    const custom = {
      ...byId('authn.lockout-disabled'),
      id: 'xx.from-policy',
      family: 'XPL',
      subject: { type: 'setting', id: '{realm}:{policy.session.name}' },
    } as SecurityCheck;
    const typed = idOf(custom, '/alpha:strict');
    const found = await locate(typed, {
      checks: [custom],
      policy: { session: { name: 'strict' } },
    });
    expect(found.candidates[0]).toMatchObject({
      check: 'xx.from-policy',
      subjectId: '/alpha:strict',
    });
    expect(
      (
        await locate(typed, {
          checks: [custom],
          policy: { session: { name: 'lax' } },
        })
      ).status
    ).toBe('not-found');
  });

  it('keeps the {realm} of a check of a component that has no realm as it is, and needs no realm', async () => {
    const custom = {
      ...byId('authn.lockout-disabled'),
      id: 'xx.idm-rule',
      family: 'XID',
      read: 'idm-access',
      evaluate: { type: 'property' },
      subject: { type: 'idm-rule', id: '{realm}' },
    } as SecurityCheck;
    const digest = securityFindingDigest({
      component: 'idm',
      check: 'xx.idm-rule',
      subjectType: 'idm-rule',
      subjectId: '{realm}',
    });
    const typed = securityFindingShortId('XID', digest);
    const spies = dependencies();
    const result = await locate(
      typed,
      { checks: [custom], realm: undefined },
      spies.dependencies
    );
    expect(result.status).toBe('found');
    expect(result.candidates[0]).toMatchObject({
      check: 'xx.idm-rule',
      component: 'idm',
      subjectId: '{realm}',
    });
    expect('realm' in result.candidates[0]).toBe(false);
    expect(result.searched.realms).toEqual([]);
    expect(spies.readRealms).not.toHaveBeenCalled();
    // a realm that is given anyway changes nothing
    expect(
      (await locate(typed, { checks: [custom], realm: 'bravo' })).candidates[0]
        .digest
    ).toBe(digest);
  });
});

describe('a finding whose subject is an element of a list', () => {
  const JOURNEYS = [
    'bravo',
    'login',
    'a journey with spaces',
    '__proto__',
    'constructor',
  ];

  it('is found in the list, once the digits are the ones of the id', async () => {
    const spies = dependencies({ journeys: JOURNEYS });
    const typed = idOf(journeyCheck, 'login');
    const result = await locate(typed, {}, spies.dependencies);
    expect(result.status).toBe('found');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      check: 'journey.session-not-gated',
      family: 'JRN',
      subjectType: 'journey',
      subjectId: 'login',
      realm: '/alpha',
      id: typed,
    });
    expect(result.read).toEqual([
      {
        source: 'journeys',
        realm: '/alpha',
        status: 'listed',
        subjects: JOURNEYS.length,
        complete: true,
      },
    ]);
    expect(result.searched.pairs).toBe(10 * JOURNEYS.length);
    expect(result.searched.checks).toHaveLength(10);
    expect(result.complete).toBe(true);
    // one list read for the realm, however many checks use it, and nothing else
    expect(spies.journeys).toHaveBeenCalledTimes(1);
    expect(spies.journeys).toHaveBeenCalledWith({
      realm: '/alpha',
      keep: expect.any(Function),
    });
    expect(spies.clients).not.toHaveBeenCalled();
  });

  it.each(['__proto__', 'constructor', 'a journey with spaces'])(
    'finds the journey named %s',
    async (name) => {
      const spies = dependencies({ journeys: JOURNEYS });
      const result = await locate(
        idOf(journeyCheck, name),
        {},
        spies.dependencies
      );
      expect(result.candidates.map((candidate) => candidate.subjectId)).toEqual(
        [name]
      );
    }
  );

  it('finds the check of the family that the id was made for, and not another check of it', async () => {
    const spies = dependencies({ journeys: JOURNEYS });
    const other = byId('journey.session-bound-ungated');
    const result = await locate(idOf(other, 'bravo'), {}, spies.dependencies);
    expect(result.candidates.map((candidate) => candidate.check)).toEqual([
      other.id,
    ]);
  });

  it('finds an OAuth 2.0 client and a setting of the same family with the same search', async () => {
    const spies = dependencies({ clients: ['matrix', 'zion'] });
    const provider = byId('oauth2.pkce-not-enforced');
    const viaClient = await locate(
      idOf(clientCheck, 'zion'),
      {},
      spies.dependencies
    );
    expect(
      viaClient.candidates.map((candidate) => candidate.subjectId)
    ).toEqual(['zion']);
    const viaProvider = await locate(
      idOf(provider, '/alpha'),
      {},
      spies.dependencies
    );
    expect(viaProvider.candidates.map((candidate) => candidate.check)).toEqual([
      provider.id,
    ]);
    expect(spies.clients).toHaveBeenCalledTimes(2);
    expect(spies.journeys).not.toHaveBeenCalled();
  });

  it('reads the list of every realm that the realm reader names, once each, and finds the realm of the id', async () => {
    const spies = dependencies({
      journeys: JOURNEYS,
      realms: ['alpha', '/bravo', '/alpha/', 'bravo/sub', '/'],
    });
    const typed = idOf(journeyCheck, 'login', '/bravo');
    const result = await locate(
      typed,
      { realm: undefined },
      spies.dependencies
    );
    expect(result.status).toBe('found');
    expect(result.candidates.map((candidate) => candidate.realm)).toEqual([
      '/bravo',
    ]);
    expect(result.searched.realms).toEqual([
      '/alpha',
      '/bravo',
      '/bravo/sub',
      '/',
    ]);
    expect(spies.readRealms).toHaveBeenCalledTimes(1);
    expect(spies.journeys.mock.calls).toEqual([
      [{ realm: '/alpha', keep: expect.any(Function) }],
      [{ realm: '/bravo', keep: expect.any(Function) }],
      [{ realm: '/bravo/sub', keep: expect.any(Function) }],
      [{ realm: '/', keep: expect.any(Function) }],
    ]);
    expect(result.read[0]).toEqual({
      source: 'realms',
      status: 'listed',
      subjects: 4,
      complete: true,
    });
    expect(result.read).toHaveLength(5);
    expect(result.complete).toBe(true);
  });

  it('does not list the realms when a realm is given', async () => {
    const spies = dependencies({ journeys: JOURNEYS });
    await locate(
      idOf(journeyCheck, 'login'),
      { realm: 'bravo' },
      spies.dependencies
    );
    expect(spies.readRealms).not.toHaveBeenCalled();
  });

  it('is not found after the lists, and never falls back to anything that reads more', async () => {
    const spies = dependencies({ journeys: JOURNEYS });
    const result = await locate(
      idOf(journeyCheck, 'not a journey'),
      { realm: undefined },
      spies.dependencies
    );
    expect(result.status).toBe('not-found');
    expect(result.candidates).toEqual([]);
    expect(result.complete).toBe(true);
    expect(spies.journeys).toHaveBeenCalledTimes(1);
    expect(spies.clients).not.toHaveBeenCalled();
    expect(spies.readRealms).toHaveBeenCalledTimes(1);
  });

  it('gives the whole subject id, and shows it cut and masked', async () => {
    const long = `https://user:pw@host.example/${'x'.repeat(6000)}`;
    const spies = dependencies({ clients: [long] });
    const result = await locate(
      idOf(clientCheck, long),
      {},
      spies.dependencies
    );
    const [candidate] = result.candidates;
    expect(candidate.subjectId).toBe(long);
    expect(candidate.subjectIdShown.length).toBeLessThan(long.length);
    expect(candidate.subjectIdShown).not.toContain('pw@');
  });

  it('takes a subject id that holds a NUL character, which only the last part of the digest may', async () => {
    const odd = 'a\u0000b';
    const spies = dependencies({ clients: [odd] });
    const result = await locate(idOf(clientCheck, odd), {}, spies.dependencies);
    expect(result.candidates.map((candidate) => candidate.subjectId)).toEqual([
      odd,
    ]);
  });

  it('counts a subject once however often the list holds it, and when a check ignores the element', async () => {
    const spies = dependencies({ journeys: ['bravo', 'bravo', 'bravo'] });
    const result = await locate(
      idOf(journeyCheck, 'bravo'),
      {},
      spies.dependencies
    );
    expect(result.searched.pairs).toBe(10);
    expect(result.read[0].subjects).toBe(1);
    const constant = {
      ...journeyCheck,
      id: 'xx.constant',
      family: 'XCN',
      subject: { type: 'journey', id: 'one' },
    } as SecurityCheck;
    const once = await locate(
      idOf(constant, 'one'),
      { checks: [constant] },
      spies.dependencies
    );
    expect(once.searched.pairs).toBe(1);
    expect(once.candidates).toHaveLength(1);
  });

  it('does not change the checks it is given', async () => {
    const before = JSON.stringify(checks);
    const spies = dependencies({ journeys: JOURNEYS });
    const result = await locate(
      idOf(journeyCheck, 'login'),
      {},
      spies.dependencies
    );
    expect(JSON.stringify(checks)).toBe(before);
    result.candidates[0].subjectId = 'changed';
    expect(
      (await locate(idOf(journeyCheck, 'login'), {}, spies.dependencies))
        .candidates[0].subjectId
    ).toBe('login');
  });
});

describe('a list that cannot be used', () => {
  const answered = (answer: unknown) => ({
    listers: { journeys: async () => answer as never },
  });
  const typed = idOf(journeyCheck, 'bravo');

  const expectUnreadable = (result: SecurityLocateResult, error?: RegExp) => {
    expect(result.status).toBe('not-found');
    expect(result.complete).toBe(false);
    expect(result.unsearched).toHaveLength(10);
    expect(result.searched.pairs).toBe(0);
    expect(result.read).toHaveLength(1);
    expect(result.read[0]).toMatchObject({
      source: 'journeys',
      status: 'failed',
      subjects: 0,
      complete: false,
    });
    if (error) expect(result.read[0].error).toMatch(error);
  };

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a text', 'bravo'],
    ['a list instead of an object', ['bravo']],
    ['an object without ids', {}],
    ['ids that are a text', { ids: 'bravo' }],
    ['ids that are an object', { ids: { 0: 'bravo', length: 1 } }],
    ['ids that an object only inherits', Object.create({ ids: ['bravo'] })],
    [
      'a getter for ids',
      {
        get ids() {
          throw new Error('getter was run');
        },
      },
    ],
    ['a proxy', new Proxy({ ids: ['bravo'] }, {})],
    ['ids that are a proxy', { ids: new Proxy(['bravo'], {}) }],
    [
      'ids that are a revoked proxy',
      (() => {
        const { proxy, revoke } = Proxy.revocable([], {});
        revoke();
        return { ids: proxy };
      })(),
    ],
  ])('is no list when the answer is %s', async (_name, answer) => {
    expectUnreadable(
      await locate(typed, {}, answered(answer)),
      /^The answer is not a list$/
    );
  });

  it('is no list when the answer is a revoked proxy, whatever the engine says of it', async () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expectUnreadable(await locate(typed, {}, answered(proxy)));
  });

  it('reads no getter and keeps no entry that is not text, and says that the list is not whole', async () => {
    const ids: unknown[] = [
      'bravo',
      7,
      null,
      { toString: () => 'x' },
      ['y'],
      undefined,
      true,
    ];
    let run = false;
    Object.defineProperty(ids, 7, {
      get: () => {
        run = true;
        return 'login';
      },
      enumerable: true,
    });
    ids[9] = 'zion'; // a hole at index 8
    const result = await locate(typed, {}, answered({ ids }));
    expect(run).toBe(false);
    expect(result.status).toBe('found');
    expect(result.read[0]).toMatchObject({
      status: 'listed',
      subjects: 2,
      complete: false,
    });
    expect(result.complete).toBe(false);
    expect(result.searched.pairs).toBe(20);
    // what is there is still searched
    expect(
      (await locate(idOf(journeyCheck, 'zion'), {}, answered({ ids })))
        .candidates
    ).toHaveLength(1);
    expect(
      (await locate(idOf(journeyCheck, 'login'), {}, answered({ ids }))).status
    ).toBe('not-found');
  });

  it('looks at no more entries than the bound, however long the list says it is', async () => {
    const huge: string[] = [];
    huge.length = 2 ** 32 - 1;
    huge[0] = 'bravo';
    const result = await locate(
      typed,
      { limits: { subjects: 50 } },
      answered({ ids: huge })
    );
    expect(result.status).toBe('found');
    expect(result.read[0]).toMatchObject({ subjects: 1, complete: false });
    expect(result.complete).toBe(false);
  });

  it('uses the first entries of a list that is longer than the bound, and says so', async () => {
    const ids = ['one', 'two', 'three', 'four', 'five'];
    const first = await locate(
      idOf(journeyCheck, 'three'),
      { limits: { subjects: 3 } },
      answered({ ids })
    );
    expect(first.status).toBe('found');
    expect(first.read[0]).toMatchObject({ subjects: 3, complete: false });
    expect(first.searched.pairs).toBe(30);
    expect(first.complete).toBe(false);
    const beyond = await locate(
      idOf(journeyCheck, 'four'),
      { limits: { subjects: 3 } },
      answered({ ids })
    );
    expect(beyond.status).toBe('not-found');
    expect(beyond.complete).toBe(false);
  });

  it('takes a list that says it is cut as cut, and a list that does not say as whole', async () => {
    expect(
      (await locate(typed, {}, answered({ ids: ['bravo'], complete: false })))
        .complete
    ).toBe(false);
    for (const complete of [true, undefined, 'false', 0, null])
      expect(
        (await locate(typed, {}, answered({ ids: ['bravo'], complete })))
          .complete
      ).toBe(true);
  });

  it('keeps the checks that its list could not be read for, and names them', async () => {
    const failing = {
      listers: {
        journeys: async () => {
          throw new Error(
            `Error reading https://user:pw@host.example failed\u001b[31m${'!'.repeat(1000)}`
          );
        },
      },
    };
    const result = await locate(typed, {}, failing);
    expectUnreadable(result);
    expect(result.read[0].error).not.toContain('pw@');
    expect((result.read[0].error as string).length).toBeLessThan(400);
    expect(result.unsearched).toContain('journey.session-not-gated');
  });

  it.each([
    [
      'throws at once',
      () => {
        throw new Error('at once');
      },
    ],
    [
      'rejects',
      async () => {
        throw new Error('later');
      },
    ],
    [
      'throws a text',
      () => {
        throw 'a text';
      },
    ],
    [
      'throws nothing',
      () => {
        throw undefined;
      },
    ],
  ])('keeps going when the lister %s', async (_name, lister) => {
    const result = await locate(
      typed,
      {},
      { listers: { journeys: lister as never } }
    );
    expectUnreadable(result);
  });

  it('keeps going when the error cannot be printed', async () => {
    const hostile = {
      get message(): string {
        throw new Error('no');
      },
    };
    const result = await locate(
      typed,
      {},
      {
        listers: {
          journeys: async () => {
            throw Object.setPrototypeOf(hostile, Error.prototype);
          },
        },
      }
    );
    expect(result.read[0].error).toBe(
      'The read failed with an error that cannot be printed'
    );
  });

  it('takes a source that the deployment does not offer as having nothing, which is not a failure', async () => {
    const result = await locate(
      typed,
      {},
      {
        listers: {
          journeys: async () => {
            throw new SecuritySourceNotApplicableError('not here');
          },
        },
      }
    );
    expect(result.status).toBe('not-found');
    expect(result.complete).toBe(true);
    expect(result.read[0]).toEqual({
      source: 'journeys',
      realm: '/alpha',
      status: 'not-applicable',
      subjects: 0,
      complete: true,
    });
    expect(result.unsearched).toEqual([]);
  });

  it('says that a source with no lister was not searched, and still searches the rest', async () => {
    const mixed = {
      ...journeyCheck,
      id: 'xx.mixed',
      family: 'JRN',
      read: 'oauth2-clients' as const,
    } as SecurityCheck;
    const result = await locate(
      typed,
      { checks: [...checks, mixed] },
      {
        listers: { journeys: async () => ({ ids: ['bravo'] }) },
      }
    );
    expect(result.status).toBe('found');
    expect(result.complete).toBe(false);
    expect(result.unsearched).toEqual(['xx.mixed']);
    expect(result.read).toContainEqual({
      source: 'oauth2-clients',
      realm: '/alpha',
      status: 'no-lister',
      subjects: 0,
      complete: false,
    });
    const without = await locate(typed, {}, {});
    expect(without.status).toBe('not-found');
    expect(without.unsearched).toHaveLength(10);
    expect(without.complete).toBe(false);
    // a lister that is not a function, and one that is a member of the prototype
    expect(
      (await locate(typed, {}, { listers: { journeys: 'x' as never } })).read[0]
        .status
    ).toBe('no-lister');
    const inherited = Object.create({
      journeys: async () => ({ ids: ['bravo'] }),
    });
    expect(
      (await locate(typed, {}, { listers: inherited })).read[0].status
    ).toBe('no-lister');
  });

  it('does not search a check whose subject cannot be hashed, and says so', async () => {
    const odd = {
      ...journeyCheck,
      id: 'xx.nul\u0000check',
      family: 'JRN',
    } as SecurityCheck;
    const result = await locate(
      typed,
      { checks: [odd, ...checks] },
      answered({ ids: ['bravo'] })
    );
    expect(result.status).toBe('found');
    expect(result.unsearched).toEqual(['xx.nul\u0000check']);
    expect(result.complete).toBe(false);
  });
});

describe('the list of realms', () => {
  const typed = idOf(journeyCheck, 'bravo', '/bravo');
  const searchWith = (realms: unknown, limits = {}) =>
    locate(
      typed,
      { realm: undefined, limits },
      {
        listers: { journeys: async () => ({ ids: ['bravo'] }) },
        readRealms: async () => realms as string[],
      }
    );

  it.each([
    ['nothing', undefined],
    ['a text', '/bravo'],
    ['an object', { 0: '/bravo', length: 1 }],
    ['a proxy', new Proxy(['/bravo'], {})],
  ])('is no list when it is %s', async (_name, realms) => {
    const result = await searchWith(realms);
    expect(result.status).toBe('not-found');
    expect(result.complete).toBe(false);
    expect(result.read).toEqual([
      {
        source: 'realms',
        status: 'failed',
        subjects: 0,
        complete: false,
        error: 'The realms are not a list of names',
      },
    ]);
  });

  it('fails without a throw when the reader throws', async () => {
    const result = await locate(
      typed,
      { realm: undefined },
      {
        readRealms: async () => {
          throw new Error('no realms');
        },
      }
    );
    expect(result.read[0]).toMatchObject({
      source: 'realms',
      status: 'failed',
      error: 'no realms',
    });
    expect(result.complete).toBe(false);
    expect(result.candidates).toEqual([]);
    // a reader that throws at once is the same
    const sync = await locate(
      typed,
      { realm: undefined },
      {
        readRealms: () => {
          throw new Error('now');
        },
      }
    );
    expect(sync.read[0]).toMatchObject({ status: 'failed', error: 'now' });
  });

  it('keeps the names that can be realms, once each, and says that the list was not whole when it drops one', async () => {
    const clean = await searchWith(['/bravo', 'bravo', '/bravo/']);
    expect(clean.searched.realms).toEqual(['/bravo']);
    expect(clean.complete).toBe(true);
    expect(clean.status).toBe('found');
    for (const bad of [
      5,
      null,
      undefined,
      '../x',
      'a b',
      'al\u0000pha',
      {},
      ['x'],
    ]) {
      const result = await searchWith(['/bravo', bad]);
      expect(result.searched.realms).toEqual(['/bravo']);
      expect(result.status).toBe('found');
      expect(result.complete).toBe(false);
    }
  });

  it('keeps no getter, no hole and no more than the bound', async () => {
    const realms: unknown[] = ['/bravo', '/a', '/b'];
    let run = false;
    Object.defineProperty(realms, 1, {
      get: () => {
        run = true;
        return '/a';
      },
      enumerable: true,
    });
    delete realms[2];
    const result = await searchWith(realms);
    expect(run).toBe(false);
    expect(result.searched.realms).toEqual(['/bravo']);
    expect(result.complete).toBe(false);
    const many = await searchWith(['/a', '/b', '/c', '/bravo'], { realms: 2 });
    expect(many.searched.realms).toEqual(['/a', '/b']);
    expect(many.status).toBe('not-found');
    expect(many.complete).toBe(false);
    const huge: string[] = [];
    huge.length = 2 ** 32 - 1;
    expect((await searchWith(huge)).complete).toBe(false);
  });

  it('is an empty list of realms that is searched, found nothing in, and whole', async () => {
    const result = await searchWith([]);
    expect(result.status).toBe('not-found');
    expect(result.searched).toEqual({ realms: [], checks: [], pairs: 0 });
    expect(result.complete).toBe(true);
  });
});

describe('the bounds of a search', () => {
  const ids = Array.from({ length: 10 }, (_, index) => `journey-${index}`);
  const spies = () => dependencies({ journeys: ids });
  const typed = idOf(journeyCheck, 'journey-9');

  it('stops working out pairs at the bound, says so, and finds what came before it', async () => {
    const some = await locate(
      idOf(journeyCheck, 'journey-1'),
      { limits: { pairs: 25 } },
      spies().dependencies
    );
    expect(some.searched.pairs).toBe(25);
    expect(some.complete).toBe(false);
    expect(some.status).toBe('found');
    const none = await locate(
      typed,
      { limits: { pairs: 0 } },
      spies().dependencies
    );
    expect(none.searched.pairs).toBe(0);
    expect(none.status).toBe('not-found');
    expect(none.complete).toBe(false);
    const all = await locate(
      typed,
      { limits: { pairs: 100 } },
      spies().dependencies
    );
    expect(all.searched.pairs).toBe(100);
    expect(all.status).toBe('found');
    expect(all.complete).toBe(true);
  });

  it('does not search the realms that come after the bound', async () => {
    const two = dependencies({ journeys: ids, realms: ['/alpha', '/bravo'] });
    const result = await locate(
      typed,
      { realm: undefined, limits: { pairs: 100 } },
      two.dependencies
    );
    expect(result.searched.realms).toEqual(['/alpha']);
    expect(two.journeys).toHaveBeenCalledTimes(1);
    expect(result.complete).toBe(false);
  });

  it('reads no list for the checks that come after the bound', async () => {
    const family = journeyCheck.family;
    const later = { ...clientCheck, family } as SecurityCheck;
    const both = dependencies({
      journeys: ids,
      clients: ['client-1', 'client-2'],
    });
    const result = await locate(
      typed,
      { checks: [journeyCheck, later], limits: { pairs: 10 } },
      both.dependencies
    );
    expect(result.searched.pairs).toBe(10);
    expect(result.complete).toBe(false);
    expect(both.journeys).toHaveBeenCalledTimes(1);
    expect(both.clients).not.toHaveBeenCalled();
    expect(result.read.map((read) => read.source)).toEqual(['journeys']);
    // and both are read when the bound is not reached
    const whole = dependencies({ journeys: ids, clients: ['client-1'] });
    const all = await locate(
      typed,
      { checks: [journeyCheck, later], limits: { pairs: 11 } },
      whole.dependencies
    );
    expect(whole.clients).toHaveBeenCalledTimes(1);
    expect(all.searched.pairs).toBe(11);
    expect(all.complete).toBe(true);
  });

  it('works out the one subject of a check that does not use the element once, and not once for each element', async () => {
    const fixed = {
      ...journeyCheck,
      id: 'xx.fixed-subject',
      subject: { type: 'journey', id: 'all:{realm}' },
    } as SecurityCheck;
    const listed = dependencies({ journeys: ids });
    const result = await locate(
      idOf(fixed, 'all:/alpha'),
      { checks: [fixed] },
      listed.dependencies
    );
    expect(result.searched.pairs).toBe(1);
    expect(result.status).toBe('found');
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].subjectId).toBe('all:/alpha');
    expect(result.complete).toBe(true);
  });

  it.each([
    ['not a number', 'x'],
    ['not a whole number', 1.5],
    ['negative', -1],
    ['not a finite number', Infinity],
    ['not a number at all', NaN],
    ['an object', {}],
  ])('takes a bound that is %s as not given', async (_name, bound) => {
    const result = await locate(
      typed,
      { limits: { pairs: bound, subjects: bound, realms: bound } as never },
      spies().dependencies
    );
    expect(result.status).toBe('found');
    expect(result.complete).toBe(true);
  });

  it('searches many subjects and every check of a family in a short time', async () => {
    const many = Array.from(
      { length: 100_000 },
      (_, index) => `journey-${index}`
    );
    const spy = dependencies({ journeys: many });
    const started = Date.now();
    const result = await locate(
      idOf(journeyCheck, 'journey-99999'),
      {},
      spy.dependencies
    );
    expect(result.status).toBe('found');
    expect(result.searched.pairs).toBe(1_000_000);
    expect(result.complete).toBe(true);
    expect(Date.now() - started).toBeLessThan(60_000);
  });
});

describe('the listers that read a realm', () => {
  const state = StateImpl({
    deploymentType: 'cloud',
    host: 'https://example.invalid/am',
    realm: 'unrelated',
  });
  /** The realm that each read saw, as its state view answered it. */
  const seen: Array<string | undefined> = [];
  const readers = (
    over: Partial<SecuritySubjectReaders> = {}
  ): SecuritySubjectReaders => ({
    readJourneys: (async ({
      state: view,
    }: {
      state: { getRealm: () => string };
    }) => {
      seen.push(view.getRealm());
      return [{ _id: 'bravo' }, { _id: 'login' }, { _id: 5 }, null, {}, 'x'];
    }) as never,
    readOAuth2ClientPages: async function* ({
      state: view,
    }: {
      state: { getRealm: () => string };
    }) {
      seen.push(view.getRealm());
      yield [{ _id: 'matrix' }, { _id: 7 }, null] as never;
      yield [{ _id: 'zion' }] as never;
    } as never,
    ...over,
  });
  beforeEach(() => {
    seen.length = 0;
  });

  it('lists the journeys and the clients of the realm that it is asked for, and leaves the state alone', async () => {
    const listers = createSecuritySubjectListers({ state }, readers());
    expect(Object.keys(listers).sort()).toEqual([
      'env-certificates',
      'idm-access',
      'journeys',
      'oauth2-clients',
      'oauth2-jwks',
      'saml-entities',
      'secret-mapping-targets',
      'secret-mappings',
    ]);
    expect(await listers.journeys?.({ realm: '/bravo' })).toEqual({
      ids: ['bravo', 'login'],
    });
    expect(await listers['oauth2-clients']?.({ realm: '/bravo' })).toEqual({
      ids: ['matrix', 'zion'],
    });
    expect(seen).toEqual(['/bravo', '/bravo']);
    expect(state.getRealm()).toBe('unrelated');
  });

  it('is found through the search, for the id of a journey and of a client', async () => {
    const listers = createSecuritySubjectListers({ state }, readers());
    const journey = await locate(
      idOf(journeyCheck, 'login', '/bravo'),
      { realm: 'bravo' },
      { listers }
    );
    expect(journey.candidates.map((candidate) => candidate.subjectId)).toEqual([
      'login',
    ]);
    const client = await locate(
      idOf(clientCheck, 'zion', '/bravo'),
      { realm: 'bravo' },
      { listers }
    );
    expect(client.candidates.map((candidate) => candidate.subjectId)).toEqual([
      'zion',
    ]);
    expect(client.read[0]).toMatchObject({
      source: 'oauth2-clients',
      subjects: 2,
      complete: true,
    });
  });

  it('names a failed read of the journeys as the scan names it, and takes a refusal of the root realm of Cloud as not offered', async () => {
    const refused = Object.assign(new Error('Request failed'), {
      response: { status: 403, data: { message: 'SECRET-BODY' } },
    });
    const failing = createSecuritySubjectListers(
      { state },
      readers({
        readJourneys: (async () => {
          throw Object.assign(new Error('boom'), { response: { status: 502 } });
        }) as never,
      })
    );
    await expect(failing.journeys?.({ realm: '/alpha' })).rejects.toThrow(
      'Error reading security journeys (HTTP 502)'
    );
    const root = createSecuritySubjectListers(
      { state },
      readers({
        readJourneys: (async () => {
          throw refused;
        }) as never,
      })
    );
    await expect(root.journeys?.({ realm: '/' })).rejects.toBeInstanceOf(
      SecuritySourceNotApplicableError
    );
    // in any other realm the same refusal is a failed read
    await expect(root.journeys?.({ realm: '/alpha' })).rejects.toThrow(
      'Error reading security journeys (HTTP 403)'
    );
    const result = await locate(
      idOf(journeyCheck, 'login', '/'),
      { realm: '/' },
      { listers: root }
    );
    expect(result.read[0].status).toBe('not-applicable');
    expect(result.complete).toBe(true);
  });

  it.each([
    ['nothing', undefined],
    ['an object', { _id: 'x' }],
    ['a text', 'bravo'],
    ['a proxy', new Proxy([{ _id: 'x' }], {})],
  ])('refuses an answer of the journeys that is %s', async (_name, answer) => {
    const listers = createSecuritySubjectListers(
      { state },
      readers({ readJourneys: (async () => answer) as never })
    );
    await expect(listers.journeys?.({ realm: '/alpha' })).rejects.toThrow(
      'The answer is not a list of journeys'
    );
  });

  it('reads no getter of a journey or a client, and passes on the failure of a page', async () => {
    let run = false;
    const tree = {};
    Object.defineProperty(tree, '_id', {
      get: () => {
        run = true;
        return 'x';
      },
      enumerable: true,
    });
    const listers = createSecuritySubjectListers(
      { state },
      readers({
        readJourneys: (async () => [tree, { _id: 'ok' }]) as never,
        readOAuth2ClientPages: async function* () {
          yield [tree as never];
          throw new Error('page 2 failed');
        } as never,
      })
    );
    expect(await listers.journeys?.({ realm: '/alpha' })).toEqual({
      ids: ['ok'],
    });
    await expect(
      listers['oauth2-clients']?.({ realm: '/alpha' })
    ).rejects.toThrow('page 2 failed');
    expect(run).toBe(false);
  });

  it('stops collecting clients at the bound and says that the list is not whole', async () => {
    const page = Array.from({ length: 100_001 }, (_, index) => ({
      _id: `client-${index}`,
    }));
    const listers = createSecuritySubjectListers(
      { state },
      readers({
        readOAuth2ClientPages: async function* () {
          yield page as never;
          throw new Error('a second page would have been read');
        } as never,
      })
    );
    const list = await listers['oauth2-clients']?.({ realm: '/alpha' });
    expect(list?.ids).toHaveLength(100_000);
    expect(list?.complete).toBe(false);
  });

  it('reads with the state itself for a source that has no realm', async () => {
    const listers = createSecuritySubjectListers({ state }, readers());
    await listers.journeys?.({});
    expect(seen).toEqual(['unrelated']);
  });

  it('lists the published keys, the hosted SAML entities and the secret mappings of the realm, and keeps the records that it read', async () => {
    const hold = createSecuritySubjectHold();
    const realms: string[] = [];
    const listers = createSecuritySubjectListers(
      { state },
      readers({
        readPublishedKeys: (async ({ state: view }) => {
          realms.push(view.getRealm());
          return [{ _id: 'sig RSA 2048' }];
        }) as never,
        readSamlStubs: (async ({ state: view }) => {
          realms.push(view.getRealm());
          return [
            {
              _id: 'aWRw',
              entityId: 'idp',
              location: 'hosted',
              roles: ['identityProvider'],
            },
            {
              _id: 'c3A',
              entityId: 'sp',
              location: 'remote',
              roles: ['serviceProvider'],
            },
          ];
        }) as never,
        readSecretMappings: (async ({ state: view }) => {
          realms.push(view.getRealm());
          return [{ _id: 'ESV/am.label' }];
        }) as never,
      }),
      hold
    );
    expect(await listers['oauth2-jwks']?.({ realm: '/bravo' })).toEqual({
      ids: ['sig RSA 2048'],
    });
    expect(await listers['saml-entities']?.({ realm: '/bravo' })).toEqual({
      ids: ['identityProvider idp'],
    });
    expect(await listers['secret-mappings']?.({ realm: '/bravo' })).toEqual({
      ids: ['ESV/am.label'],
    });
    // the mappings have the same subjects for both of their sources, and are listed once
    expect(
      await listers['secret-mapping-targets']?.({ realm: '/bravo' })
    ).toEqual({ ids: ['ESV/am.label'] });
    expect(realms).toEqual(['/bravo', '/bravo', '/bravo']);
    expect(hold.publishedKeys.get('/bravo')).toEqual([{ _id: 'sig RSA 2048' }]);
    expect(hold.secretMappings.get('/bravo')).toEqual([
      { _id: 'ESV/am.label' },
    ]);
    expect(state.getRealm()).toBe('unrelated');
  });

  it('takes a refused list of providers in the root realm of Cloud as not offered, and any other failure as a failure', async () => {
    const listers = createSecuritySubjectListers(
      { state },
      readers({
        readSamlStubs: (async () => {
          throw Object.assign(new Error('refused'), {
            response: { status: 403 },
          });
        }) as never,
      })
    );
    await expect(
      listers['saml-entities']?.({ realm: '/' })
    ).rejects.toBeInstanceOf(SecuritySourceNotApplicableError);
    await expect(
      listers['saml-entities']?.({ realm: '/alpha' })
    ).rejects.toThrow('Error reading security SAML entities (HTTP 403)');
  });
});
