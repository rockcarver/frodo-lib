import {
  cpuMilliseconds,
  leastCpuMilliseconds,
} from '../../test/utils/CpuTime';
import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import {
  compileSecurityRegex,
  safeSecurityEvidenceValue,
  safeSecurityPathProblem,
  safeSecurityPlanValue,
  SECURITY_REGEX_INPUT_MAX_LENGTH,
  SECURITY_VALUE_MAX_LENGTH,
  securityHasOwn,
  securityOwnMember,
  securityPathProblem,
  securityRegexProblem,
  securityRegexTest,
} from './Safety';

/** What an accepted pattern may cost on one capped value, in milliseconds of CPU time. */
const CPU_BUDGET_MS = 200;

/**
 * CPU time of the first run of a pattern on a value, the least of up to five fresh
 * expressions (see `CpuTime.ts`: the runs stop at the first one under the budget, so a
 * quiet machine costs one run). The first run is the slow one (V8 interprets an
 * expression the first time it runs on a text shorter than 1000 characters), so a fresh
 * expression is used each time; the least of several keeps a busy machine that shares
 * its cores from failing the test.
 */
const firstRunCpu = (pattern: string, value: string): number =>
  leastCpuMilliseconds(
    () => securityRegexTest(new RegExp(pattern), value),
    CPU_BUDGET_MS
  );

/** Values that make a backtracking engine work hard, at lengths around every limit. */
const adversarialValues = (size: number): string[] => [
  'a'.repeat(size),
  `${'a'.repeat(size - 1)}!`,
  'ab'.repeat(size / 2),
  ' '.repeat(size),
  '/a'.repeat(size / 2),
  `http://${'x.'.repeat(size / 2 - 4)}`,
  'a'.repeat(size / 2) + 'x'.repeat(size / 2),
];

describe('security regular expressions', () => {
  it.each([
    ['(a+)+$', 'nested quantifier'],
    ['(a|aa)+$', 'repeated alternation'],
    ['(a*)*b', 'star of a star'],
    ['^(([a-z])+.)+[A-Z]([a-z])+$', 'repeated group with an inner quantifier'],
    ['(a|b)*c', 'repeated alternation with star'],
    ['((a+)b)+', 'quantifier two groups deep'],
    ['(\\d+){2,}', 'counted repeat of a quantified group'],
    ['(?:a|b)+', 'non-capturing repeated alternation'],
  ])('refuses the catastrophic pattern %s (%s)', (pattern) => {
    expect(securityRegexProblem(pattern)).toMatch(/repeated group/);
    expect(() => compileSecurityRegex(pattern)).toThrow(/repeated group/);
  });

  it.each([
    ['(a)\\1', /backreferences/],
    ['(?<x>a)\\k<x>', /backreferences/],
    ['a(?=b)', /lookaround/],
    ['a(?!b)', /lookaround/],
    ['(?<=a)b', /lookaround/],
    ['(?<!a)b', /lookaround/],
    ['a'.repeat(201), /at most 200 characters/],
    ['[', /invalid/],
    ['a+b+', /at most one unbounded/],
    ['a*a*a*b', /at most one unbounded/],
    ['a{2,}b*', /at most one unbounded/],
    ['a?a?a?a?a?a?a?a?a?b', /too many bounded/],
    ['a?a?a?a?a+b', /too many bounded/],
    ['a{1,16}a{1,16}b', /too many bounded/],
  ])('refuses %s', (pattern, reason) => {
    expect(securityRegexProblem(pattern)).toMatch(reason);
  });

  it('refuses a pattern that is not text', () => {
    expect(securityRegexProblem(42)).toMatch(/must be text/);
    expect(securityRegexProblem(undefined)).toMatch(/must be text/);
  });

  const accepted = [
    '^http://|\\*',
    '^openid(\\||$)',
    '^\\s*[hH][tT][tT][pP]://|\\*',
    '^https?://[^/]*\\.example\\.com(/|$)',
    '^[a-z]+://',
    '\\.example\\.com$',
    'a+b',
    'a?a+b',
    'a{1,16}b',
    '(abc)+',
    '(a|b)',
    'x{0}y',
    '(a|a)(a|a)(a|a)b',
    '(a|a)a*c',
    '(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)(a|b)c',
    '^(?:http|https)://[^/]+$',
    '^(?<scheme>http|https)://[^/]+$',
    '^(foo|foobar|fo)$',
  ];

  it.each(accepted)('accepts %s', (pattern) => {
    expect(securityRegexProblem(pattern)).toBeNull();
    expect(compileSecurityRegex(pattern)).toBeInstanceOf(RegExp);
  });

  it('accepts the largest allowed combination of bounded quantifiers', () => {
    expect(securityRegexProblem('a?a+b')).toBeNull();
    expect(securityRegexProblem('a?a?a+b')).toMatch(/too many bounded/);
    expect(securityRegexProblem('a?a?a?a?a?a?a?a?b')).toBeNull();
  });

  it('runs every accepted pattern within 200 ms of CPU time on adversarial values of every length', () => {
    for (const size of [
      SECURITY_VALUE_MAX_LENGTH,
      998,
      SECURITY_REGEX_INPUT_MAX_LENGTH,
    ]) {
      for (const pattern of accepted) {
        for (const value of adversarialValues(size)) {
          expect(firstRunCpu(pattern, value)).toBeLessThan(CPU_BUDGET_MS);
        }
      }
    }
  });

  it('cuts a tested value to the first 256 characters before matching', () => {
    expect(SECURITY_REGEX_INPUT_MAX_LENGTH).toBe(256);
    const expression = compileSecurityRegex('b$');
    const last = SECURITY_REGEX_INPUT_MAX_LENGTH;
    expect(securityRegexTest(expression, `${'a'.repeat(last)}b`)).toBe(false);
    expect(securityRegexTest(expression, `${'a'.repeat(last - 1)}b`)).toBe(
      true
    );
    expect(securityRegexTest(expression, `${'a'.repeat(last * 100)}b`)).toBe(
      false
    );
    // the end anchor matches at the end of the cut text: the documented limit
    expect(securityRegexTest(expression, `${'a'.repeat(last - 1)}bc`)).toBe(
      true
    );
    expect(securityRegexTest(compileSecurityRegex('^1$'), 1)).toBe(true);
  });

  it('keeps what the bundled patterns look at inside the cut, and says what lies beyond it', () => {
    const start = compileSecurityRegex('^\\s*[hH][tT][tT][pP]://|\\*');
    const scope = compileSecurityRegex('^openid(\\||$)');
    const long = 'x'.repeat(SECURITY_REGEX_INPUT_MAX_LENGTH * 4);
    // the start of a long value is seen
    expect(securityRegexTest(start, `http://host.example/${long}`)).toBe(true);
    expect(securityRegexTest(start, `HTTP://host.example/${long}`)).toBe(true);
    expect(securityRegexTest(start, `https://*.host.example/${long}`)).toBe(
      true
    );
    expect(securityRegexTest(scope, `openid|${long}`)).toBe(true);
    expect(securityRegexTest(scope, `openid${long}`)).toBe(false);
    expect(securityRegexTest(scope, 'openid')).toBe(true);
    // a character that lies beyond the cut is not seen: this is the documented limit
    expect(securityRegexTest(start, `https://host.example/${long}*`)).toBe(
      false
    );
    expect(
      securityRegexTest(start, `${' '.repeat(300)}http://host.example/`)
    ).toBe(false);
  });
});

describe('the work of an accepted regular expression is bounded', () => {
  const dots = (count: number) => '.'.repeat(count);
  // One unbounded quantifier and a long continuation: at 4096 characters these
  // took 395 to 820 ms of CPU time before the text was cut.
  const polynomial = [
    `.*[^a]${dots(190)}`,
    `.*.?[^a]${dots(170)}`,
    `a*a?\\W${dots(184)}`,
    `.*(?:.|.)[^a]${dots(170)}`,
    `\\w*a?[^ab]${dots(180)}`,
    `[^x]*(?:a|b)[^a]${dots(170)}`,
    `^.+.?[^a]${dots(170)}`,
    `.*?[^a]${dots(185)}`,
  ];

  it.each(polynomial)('accepts the polynomial pattern %#', (pattern) => {
    expect(securityRegexProblem(pattern)).toBeNull();
  });

  it.each(polynomial)(
    'runs the polynomial pattern %# within 200 ms of CPU time on every adversarial value',
    (pattern) => {
      for (const size of [4 * SECURITY_VALUE_MAX_LENGTH, 999, 256]) {
        for (const value of adversarialValues(size)) {
          expect(firstRunCpu(pattern, value)).toBeLessThan(CPU_BUDGET_MS);
        }
      }
    }
  );

  it('keeps the cut under the length at which V8 stops interpreting a first run', () => {
    // V8 compiles an expression at once for a text of 1000 characters or more
    // and interprets its first run on a shorter one, about 15 times slower. The
    // cut is far under that length, so the slow first run is a short one.
    expect(SECURITY_REGEX_INPUT_MAX_LENGTH).toBeLessThan(500);
  });

  it('runs every accepted pattern of a generated polynomial family within 200 ms of CPU time', () => {
    let seed = 20261209;
    const next = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(items: T[]): T => items[Math.floor(next() * items.length)];
    const heads = ['.*', 'a*', '.+', '[^x]*', '\\w*', '[ab]*', '\\S*', '.*?'];
    const optional = ['', '', '.?', 'a?', '(?:.|.)', '(?:a|b)'];
    const middles = ['[^a]', 'b', '[^b]', '\\d', '\\W', '[b-z]', '/'];
    const units = ['.', 'a', '\\w', '[ab]', '[^x]', '\\S'];
    const generated = new Set<string>();
    while (generated.size < 80) {
      const unit = pick(units);
      const head = pick(heads) + pick(optional) + pick(middles);
      const pattern = `${pick(['', '^', 'x?'])}${head}${unit.repeat(
        Math.floor((190 - head.length) / unit.length) - Math.floor(next() * 40)
      )}`;
      if (pattern.length <= 200) generated.add(pattern);
    }
    const acceptedPatterns = [...generated].filter(
      (pattern) => securityRegexProblem(pattern) === null
    );
    expect(acceptedPatterns.length).toBeGreaterThan(40);
    for (const pattern of acceptedPatterns) {
      for (const value of [
        'a'.repeat(SECURITY_VALUE_MAX_LENGTH),
        'a'.repeat(SECURITY_REGEX_INPUT_MAX_LENGTH - 1),
        'b'.repeat(999),
        'ab'.repeat(500),
      ]) {
        expect(firstRunCpu(pattern, value)).toBeLessThan(CPU_BUDGET_MS);
      }
    }
  }, 120000);
});

describe('alternation in a regular expression', () => {
  const sequence = (group: string, count: number, tail = 'b') =>
    group.repeat(count) + tail;

  it.each([4, 5, 8, 14, 20, 24, 39])(
    'refuses %i groups in a row whose branches can match the same text, at load',
    (count) => {
      const pattern = sequence('(a|a)', count);
      expect(pattern.length).toBeLessThanOrEqual(200);
      expect(securityRegexProblem(pattern)).toMatch(/too many alternations/);
      expect(() => compileSecurityRegex(pattern)).toThrow(
        /too many alternations/
      );
    }
  );

  it.each([
    ['(a|a)(a|a)(a|a)(a|a)(a|a)a*c', 'with an unbounded quantifier behind it'],
    ['(a|)(a|)(a|)(a|)b', 'with an empty branch'],
    ['(|a)(|a)(|a)(|a)b', 'with an empty first branch'],
    ['(a|aa)(a|aa)(a|aa)(a|aa)b', 'sharing a first character'],
    ['(a|b|a)(a|b|a)b', 'with one first character twice among three'],
    ['(.|.)(.|.)(.|.)(.|.)b', 'of wildcards'],
    ['(\\w|\\d)(\\w|\\d)(\\w|\\d)(\\w|\\d)b', 'of escapes that are classes'],
    ['(?:a|a)(?:a|a)(?:a|a)(?:a|a)b', 'in non-capturing groups'],
    ['(?<n>a|a)(?<m>a|a)(?<o>a|a)(?<p>a|a)b', 'in named groups'],
    ['(a|a|a)(a|a|a)b', 'of three branches'],
    ['(a?b|c)(a?b|c)(a?b|c)(a?b|c)x', 'whose first atom is optional'],
    ['(a{1}|c)(a{1}|c)(a{1}|c)(a{1}|c)x', 'whose first atom is counted'],
    ['([ab]|c)([ab]|c)([ab]|c)([ab]|c)x', 'that start with a class'],
    ['(^|a)(^|a)(^|a)(^|a)x', 'that start with the start anchor'],
    ['($|$)($|$)($|$)($|$)x', 'that start with the same anchor'],
    ['((a|b)c|d)((a|b)c|d)((a|b)c|d)((a|b)c|d)x', 'that start with a group'],
    ['(\\d|a)(\\d|a)(\\d|a)(\\d|a)x', 'that start with a digit class'],
  ])('refuses the sequence %s (%s)', (pattern) => {
    expect(securityRegexProblem(pattern)).toMatch(
      /too many (alternations|bounded)/
    );
  });

  it('counts every alternation against the same budget as the bounded quantifiers', () => {
    expect(securityRegexProblem('(a|a)(a|a)(a|a)a*c')).toMatch(
      /too many bounded/
    );
    expect(securityRegexProblem('(a|a)a*c')).toBeNull();
    expect(securityRegexProblem('(a|a)a?a*c')).toMatch(/too many bounded/);
    expect(securityRegexProblem('(a|a)a?a?a?a?a?b')).toBeNull();
    expect(securityRegexProblem('(a|a)(a|a)a?a?a?a?a?a?b')).toBeNull();
    expect(securityRegexProblem('(a|a)(a|a)a?a?a?a?a?a?a?a?a?b')).toMatch(
      /too many bounded/
    );
  });

  it('accepts a group whose branches start with different characters at no cost', () => {
    for (const pattern of [
      sequence('(a|b)', 39),
      sequence('(\\.|\\/|$)', 10),
      sequence('(a|b|c|d|e|f|g|h)', 10),
      '^https?://[^/]*\\.example\\.com(/|$)',
      '^(?:openid|profile|email)$',
      '(a|b)(c|d)(e|f)',
      '(x|y)(a|a)(a|a)b',
    ])
      expect(securityRegexProblem(pattern)).toBeNull();
    expect(securityRegexProblem('(a|b|a)')).toBeNull();
    expect(securityRegexProblem('(a|b|a)(a|b|a)')).toMatch(
      /too many alternations/
    );
  });

  it('runs an accepted sequence of the largest size within the CPU limit', () => {
    const size = SECURITY_VALUE_MAX_LENGTH;
    for (const pattern of [
      '(a|a)(a|a)(a|a)b',
      sequence('(a|b)', 39),
      '(a|a)a*c',
    ]) {
      for (const value of ['a'.repeat(size), `${'ab'.repeat(size / 2)}`]) {
        expect(firstRunCpu(pattern, value)).toBeLessThan(CPU_BUDGET_MS);
      }
    }
  });
});

describe('group prefixes in a regular expression', () => {
  it('does not count the question mark of a non-capturing or a named group as a quantifier', () => {
    expect(
      securityRegexProblem('(?:a?)(?:b?)(?:c?)(?:d?)(?:e?)(?:f?)(?:g?)(?:h?)x')
    ).toBeNull();
    expect(
      securityRegexProblem(
        '(?:a?)(?:b?)(?:c?)(?:d?)(?:e?)(?:f?)(?:g?)(?:h?)(?:i?)x'
      )
    ).toMatch(/too many bounded/);
    expect(
      securityRegexProblem('(?:a)(?:b)(?:c)(?:d)(?:e)(?:f)(?:g)(?:h)(?:i)x')
    ).toBeNull();
    expect(securityRegexProblem('(?<one>a)(?<two>b)(?<three>c)+')).toBeNull();
    expect(securityRegexProblem('^(?:http|https)://[^/]+$')).toBeNull();
    expect(securityRegexProblem('(?:ab)+c')).toBeNull();
  });

  it('keeps a quantifier after a non-capturing group counted', () => {
    expect(securityRegexProblem('(?:a|b)+')).toMatch(/repeated group/);
    expect(securityRegexProblem('(?:a?)+')).toMatch(/repeated group/);
    expect(securityRegexProblem('(?:ab)?(?:cd)?x')).toBeNull();
  });

  it.each(['(?<=a)b', '(?<!a)b', 'a(?=b)', 'a(?!b)'])(
    'refuses the lookaround %s',
    (pattern) => {
      expect(securityRegexProblem(pattern)).toMatch(/lookaround/);
    }
  );

  it('refuses a modifier group, whether or not this runtime knows it', () => {
    const problem = securityRegexProblem('(?i:a)b');
    expect(problem).not.toBeNull();
    expect(problem).toMatch(/invalid|only plain/);
  });
});

describe('the regular expressions of the bundled catalogue', () => {
  const patternsOf = (value: unknown, out: string[] = []): string[] => {
    if (Array.isArray(value)) for (const item of value) patternsOf(item, out);
    else if (value && typeof value === 'object') {
      const entry = value as Record<string, unknown>;
      if (typeof entry.matching === 'string') out.push(entry.matching);
      if (entry.op === 'anyMatches' && typeof entry.value === 'string')
        out.push(entry.value);
      for (const item of Object.values(entry)) patternsOf(item, out);
    }
    return out;
  };

  it('are all inside the accepted subset', () => {
    const patterns = patternsOf(BUILTIN_SECURITY_CATALOGUE.checks);
    expect(patterns.length).toBeGreaterThan(0);
    for (const pattern of patterns)
      expect(securityRegexProblem(pattern)).toBeNull();
  });
});

describe('security paths', () => {
  it.each(['__proto__', 'prototype', 'constructor'])(
    'refuses %s as any segment of a path',
    (segment) => {
      for (const path of [
        segment,
        `a.${segment}`,
        `${segment}.x`,
        `a.${segment}.b`,
      ])
        expect(securityPathProblem(path)).toMatch(/forbidden segment/);
    }
  );

  it('refuses an empty path, a non-text path and the whole object', () => {
    expect(securityPathProblem('')).toMatch(/non-empty/);
    expect(securityPathProblem(undefined)).toMatch(/non-empty/);
    expect(securityPathProblem('.')).toMatch(/whole-object/);
    expect(securityPathProblem('a.b')).toBeNull();
  });

  it('accepts only registered paths for a source', () => {
    expect(
      safeSecurityPathProblem('password-policy', 'validator.enabled')
    ).toBeNull();
    expect(
      safeSecurityPathProblem(
        'oauth2-clients',
        'coreOAuth2ClientConfig.userpassword'
      )
    ).toMatch(/not registered as safe/);
  });
});

describe('security evidence values', () => {
  it('keeps scalars and lists of scalars and omits objects', () => {
    expect(safeSecurityEvidenceValue({ secret: 'x' })).toBe('[object omitted]');
    expect(safeSecurityEvidenceValue([1, 'a', true, null, { a: 1 }])).toEqual([
      1,
      'a',
      true,
      null,
      '[object omitted]',
    ]);
  });

  it('cuts long text, long lists and deep lists', () => {
    expect(
      (safeSecurityEvidenceValue('x'.repeat(10000)) as string).length
    ).toBe(SECURITY_VALUE_MAX_LENGTH);
    expect(
      (safeSecurityEvidenceValue(new Array(5000).fill(1)) as number[]).length
    ).toBe(1000);
    let nested: unknown = 'leaf';
    for (let level = 0; level < 5000; level++) nested = [nested];
    expect(JSON.stringify(safeSecurityEvidenceValue(nested))).toContain(
      '[object omitted]'
    );
  });

  it('keeps a list nested 8 levels and omits the 9th level', () => {
    const nest = (levels: number): unknown => {
      let nested: unknown = 'leaf';
      for (let level = 0; level < levels; level++) nested = [nested];
      return nested;
    };
    expect(JSON.stringify(safeSecurityEvidenceValue(nest(8)))).toBe(
      `${'['.repeat(8)}"leaf"${']'.repeat(8)}`
    );
    expect(JSON.stringify(safeSecurityEvidenceValue(nest(9)))).toBe(
      `${'['.repeat(8)}"[object omitted]"${']'.repeat(8)}`
    );
    expect(JSON.stringify(safeSecurityEvidenceValue(nest(50)))).toBe(
      `${'['.repeat(8)}"[object omitted]"${']'.repeat(8)}`
    );
  });

  it('masks the user info of a URL', () => {
    expect(
      safeSecurityEvidenceValue(
        ['http://user:canary-token', '@host.example/cb?x=1'].join('')
      )
    ).toBe('http://***@host.example/cb?x=1');
    expect(safeSecurityEvidenceValue('https://host.example/cb')).toBe(
      'https://host.example/cb'
    );
    const mail = ['mail: a', '@b.example'].join('');
    expect(safeSecurityEvidenceValue(mail)).toBe(mail);
  });

  it('masks a bearer credential and a token that starts like a JSON web token', () => {
    // built from parts, as the addresses are, so that no line reads like a credential
    const word = ['canary', 'token', 'value', '7'].join('-');
    const web = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ4In0', 'c2lnbmF0dXJl'].join(
      '.'
    );
    expect(safeSecurityEvidenceValue(`Bearer ${word}`)).toBe('Bearer ***');
    expect(safeSecurityEvidenceValue(`login with bearer\t${word}, again`)).toBe(
      'login with bearer\t***, again'
    );
    expect(safeSecurityEvidenceValue(`Basic ${word}=`)).toBe('Basic ***');
    expect(safeSecurityEvidenceValue(`Bearer ${web}`)).toBe('Bearer ***');
    expect(safeSecurityEvidenceValue(`token ${web} used`)).toBe(
      'token *** used'
    );
    expect(safeSecurityEvidenceValue(`${web.slice(0, 14)}`)).toBe('***');
    expect(safeSecurityEvidenceValue([`Bearer ${word}`])).toEqual([
      'Bearer ***',
    ]);
    expect(safeSecurityPlanValue({ k: `Bearer ${word}` })).toEqual({
      k: 'Bearer ***',
    });
    for (const plain of [
      'Password reset',
      'Bearer',
      'eyJ',
      'a bearer-less journey',
    ])
      expect(safeSecurityEvidenceValue(plain)).toBe(plain);
  });

  it('keeps a name that starts with Basic or Bearer, because a word is not a token', () => {
    for (const name of [
      'Basic Login',
      'Basic Registration',
      'Basic Web App',
      'The basic journey',
      'Login (Basic auth)',
      'Passwordless Basic Profile',
      'Basic Self-Service',
      'Bearer Authentication',
      'Basic Login v2',
      'Basic Login(v2)',
    ])
      expect(safeSecurityEvidenceValue(name)).toBe(name);
    // a token that is shaped like one is masked: a digit, an equals sign, a dot, a plus or a slash decides
    for (const [text, masked] of [
      ['Basic Registration2', 'Basic ***'],
      ['Basic dXNlcjpwYXNz=', 'Basic ***'],
      ['Basic abcdefgh.ijkl', 'Basic ***'],
      ['Basic abcdefgh+ijkl', 'Basic ***'],
      ['Bearer abcdefgh/ijkl)', 'Bearer ***'],
      ['Basic abcd123', 'Basic abcd123'],
    ])
      expect(safeSecurityEvidenceValue(text)).toBe(masked);
  });

  it('masks a token from 8 characters on and keeps one of 7, with the digit that makes it a token', () => {
    for (const [text, expected] of [
      ['Bearer abcd123', 'Bearer abcd123'],
      ['Bearer abcd1234', 'Bearer ***'],
      ['Bearer abcd12345', 'Bearer ***'],
      ['Basic abc12345', 'Basic ***'],
      ['Basic abc1234', 'Basic abc1234'],
      ['Basic a.b.c.d.', 'Basic ***'],
      ['Basic a.b.c.d', 'Basic a.b.c.d'],
    ])
      expect([text, safeSecurityEvidenceValue(text)]).toEqual([text, expected]);
  });

  it('masks a secret that is written as name=value or as a quoted member, and keeps a name with a colon', () => {
    // built from parts so that no line reads like a credential
    const value = ['made', 'up', 'value'].join('-');
    for (const [text, masked] of [
      [`password=${value}`, 'password=***'],
      [
        `https://h/cb?client_secret=${value}&x=1`,
        'https://h/cb?client_secret=***&x=1',
      ],
      [`DB_PASSWORD="${value} and more"`, 'DB_PASSWORD="***"'],
      [`{"clientSecret":"${value}","a":1}`, '{"clientSecret":"***","a":1}'],
      [`{\\"apiKey\\": \\"${value}\\"}`, '{\\"apiKey\\": \\"***\\"}'],
      [`'secret': '${value}'`, "'secret': '***'"],
    ])
      expect(safeSecurityEvidenceValue(text)).toBe(masked);
    // only a whole reference is filled in later
    for (const [text, masked] of [
      [['password=&{esv.x|', 'made-up}'].join(''), 'password=***'],
      [['password={SSHA}', 'bWFkZS11cA=='].join(''), 'password=***'],
      [['{"password":"&{name|', 'made-up}"}'].join(''), '{"password":"***"}'],
      [['{password=', 'made-up}'].join(''), '{password=***}'],
      ['secret=${A} and more', 'secret=${A} and more'],
    ])
      expect(safeSecurityEvidenceValue(text)).toBe(masked);
    for (const plain of [
      'Reset Password: Journey',
      'password=${NAME}',
      'password=&{esv.name}',
      '{"password":""}',
      '{"password":"&{esv.name}"}',
      'passwordPolicy=strict',
      'the "password" of a user',
    ])
      expect(safeSecurityEvidenceValue(plain)).toBe(plain);
  });

  it('masks a PEM private key, and keeps a text that only names its first line', () => {
    const key = [
      '-----BEGIN PRIVATE KEY-----',
      'MADEUPMADEUPMADEUPMADEUPMADEUP',
      '-----END PRIVATE KEY-----',
    ].join('\n');
    expect(safeSecurityEvidenceValue(`a ${key} b`)).toBe('a *** b');
    expect(safeSecurityPlanValue({ k: key })).toEqual({ k: '***' });
    const names = "replace('-----BEGIN PRIVATE KEY-----', '')";
    expect(safeSecurityEvidenceValue(names)).toBe(names);
  });

  it('counts the underscore as a character of a token, so that the credentials of the usual services are masked', () => {
    // built from parts so that no line reads like a credential
    const github = ['ghp', '1234567890abcdefABCD'].join('_');
    const stripe = ['sk', 'live', 'abcdefgh1234'].join('_');
    for (const token of [github, stripe, 'ab1_cdef', 'a_1_2_3_4'])
      expect([token, safeSecurityEvidenceValue(`Bearer ${token}`)]).toEqual([
        token,
        'Bearer ***',
      ]);
    // the underscore alone makes no token of a name
    expect(safeSecurityEvidenceValue('Basic Login_Page')).toBe(
      'Basic Login_Page'
    );
    expect(safeSecurityEvidenceValue('Basic a_b_c_d_e_f')).toBe(
      'Basic a_b_c_d_e_f'
    );
  });

  it('masks a bearer credential that a cut leaves unfinished at the end', () => {
    const cut = safeSecurityEvidenceValue(
      `${'x'.repeat(SECURITY_VALUE_MAX_LENGTH - 12)} Bearer S3CRET-CAN-ARY-TAIL`
    ) as string;
    expect(cut).not.toContain('S3');
    expect(cut.endsWith('Bearer ***')).toBe(true);
  });

  // Built from parts so that no line of this file reads like an address.
  const withInfo = (before: string, info: string, after: string) =>
    [before, info, '@', after].join('');
  const secret = 'S3CRET-CANARY';
  const masked: [string, string, string][] = [
    [
      'a leading space',
      withInfo(' http://u:' + secret, '', 'a/cb'),
      ' http://***@a/cb',
    ],
    [
      'a leading tab',
      withInfo('\thttp://u:' + secret, '', 'a/cb'),
      '\thttp://***@a/cb',
    ],
    [
      'a leading new line',
      withInfo('\nhttp://u:' + secret, '', 'a/cb'),
      '\nhttp://***@a/cb',
    ],
    [
      'an upper-case scheme',
      withInfo('HTTP://u:' + secret, '', 'a/cb'),
      'HTTP://***@a/cb',
    ],
    [
      'a mixed-case scheme',
      withInfo('hTtPs://u:' + secret, '', 'a/cb'),
      'hTtPs://***@a/cb',
    ],
    [
      'another scheme',
      withInfo('ldaps://cn=admin:' + secret, '', 'dir.example/x'),
      'ldaps://***@dir.example/x',
    ],
    [
      'a scheme with a dot and a plus',
      withInfo('git+ssh.v2://u:' + secret, '', 'h/x'),
      'git+ssh.v2://***@h/x',
    ],
    [
      'no user name',
      withInfo('redis://:' + secret, '', 'h:6379'),
      'redis://***@h:6379',
    ],
    [
      'a scheme in front of the slashes',
      withInfo('jdbc:mysql://u:' + secret, '', 'h/db'),
      'jdbc:mysql://***@h/db',
    ],
    ['no scheme', withInfo('//u:' + secret, '', 'h/x'), '//***@h/x'],
    [
      'a sentence',
      withInfo('see http://u:' + secret, '', 'h/x for details'),
      'see http://***@h/x for details',
    ],
    [
      'a URL in brackets',
      withInfo('(http://u:' + secret, '', 'h/x)'),
      '(http://***@h/x)',
    ],
    [
      'an at sign and colons in the user info',
      withInfo('http://us:er:p', '', 'ss@' + secret + ':w@host/x'),
      'http://***@host/x',
    ],
    [
      'a percent-encoded password',
      withInfo('http://u:' + secret + '%40x', '', 'h/x'),
      'http://***@h/x',
    ],
    [
      'two URLs',
      withInfo('http://a:' + secret, '', 'h1/x ') +
        withInfo('https://b:' + secret, '', 'h2/y'),
      'http://***@h1/x https://***@h2/y',
    ],
    [
      'two URLs without a space between',
      withInfo('http://a:' + secret, '', 'h1/x,') +
        withInfo('http://b:' + secret, '', 'h2'),
      'http://***@h1/x,http://***@h2',
    ],
    [
      'a user info that ends at the question mark of the next URL',
      withInfo('http://a:' + secret, '', 'h?x=1'),
      'http://***@h?x=1',
    ],
  ];

  it.each(masked)(
    'masks the user info of a URL with %s',
    (_name, text, expected) => {
      const result = safeSecurityEvidenceValue(text) as string;
      expect(result).toBe(expected);
      expect(result).not.toContain(secret);
      expect(result).not.toContain('S3');
    }
  );

  it.each(masked)(
    'masks the same text in a list, in a plan value and as a key (%s)',
    (_name, text) => {
      const nested = {
        list: [text, [text]],
        [text]: text,
        deep: { a: [{ b: text }] },
      };
      expect(
        JSON.stringify(safeSecurityEvidenceValue([text, [text]]))
      ).not.toContain('S3');
      expect(JSON.stringify(safeSecurityPlanValue(nested))).not.toContain('S3');
    }
  );

  it.each([
    'https://host.example/cb',
    'https://host.example/a?b=c' + '@d',
    'https://host.example?b=c' + '@d',
    'https://host.example/#a' + '@b',
    ['mail: a', '@b.example'].join(''),
    ['mailto:a', '@b.example'].join(''),
    'a/b//c',
    'file:///etc/hosts',
    // whitespace ends an address: a comment and a mail address after it are not user info
    ['see // a note, write to a', '@b.example'].join(''),
    ['https://host.example/cb\tnote: a', '@b.example'].join(''),
    ['//host.example\nowner: a', '@b.example'].join(''),
    '',
  ])('leaves %p as it is', (text) => {
    expect(safeSecurityEvidenceValue(text)).toBe(text);
  });

  it('masks the user info of a URL that stands early in a text that is cut', () => {
    const url = ['http://user:', secret, '@host.example/cb'].join('');
    const text = `${url} ${'x'.repeat(SECURITY_VALUE_MAX_LENGTH + 900)}`;
    for (const value of [
      safeSecurityEvidenceValue(text) as string,
      safeSecurityPlanValue(text) as string,
      (safeSecurityEvidenceValue([text]) as string[])[0],
      Object.keys(safeSecurityPlanValue({ [text]: 1 }) as object)[0],
    ]) {
      expect(value).not.toContain(secret);
      expect(value.startsWith('http://***@host.example/cb x')).toBe(true);
      expect(value.length).toBeLessThanOrEqual(SECURITY_VALUE_MAX_LENGTH + 8);
    }
  });

  it('hides the unfinished address at the end of a text that was cut', () => {
    const start = 'x'.repeat(SECURITY_VALUE_MAX_LENGTH - 12);
    // the cut falls inside the user info: the closing at sign is already gone
    const cut = safeSecurityEvidenceValue(
      withInfo(`${start}//user:S3CRET-CAN`, 'ARY', 'host.example/x')
    ) as string;
    expect(cut.length).toBeLessThanOrEqual(SECURITY_VALUE_MAX_LENGTH);
    expect(cut).not.toContain('S3');
    expect(cut.endsWith('//***')).toBe(true);
    // a cut that is not inside an address leaves the text alone
    expect(
      safeSecurityEvidenceValue(`${'x'.repeat(SECURITY_VALUE_MAX_LENGTH)}tail`)
    ).toBe('x'.repeat(SECURITY_VALUE_MAX_LENGTH));
  });

  // No time limit: what a runner needs for this work differs several times (the least of five was over 200 ms on a
  // loaded runner, for about 50 ms on a laptop). The same number of characters is masked in texts of the largest size and
  // in texts of an eighth of it, eight times as many: a linear mask takes about as long for both, one whose work grows
  // with the square of the length takes eight times as long for the large ones.
  const SHAPES: [string, (size: number) => string][] = [
    ['one address with a long host', (size) => `//${'a'.repeat(size)}`],
    ['many short addresses', (size) => '//a'.repeat(size / 3)],
    ['slashes', (size) => '/'.repeat(size)],
    ['addresses that end in a query', (size) => '//?'.repeat(size / 3)],
    ['addresses that end in a blank', (size) => '// '.repeat(size / 3)],
    [
      'a long text in front of an address',
      (size) => `${'a:'.repeat(size / 2)}//`,
    ],
  ];
  const SMALL = SECURITY_VALUE_MAX_LENGTH / 8;

  /** The least CPU time of five runs, after one that is not timed. A run that does not return is interrupted. */
  const leastOfFive = (run: () => void) => {
    run();
    return Math.min(
      ...Array.from({ length: 5 }, () => cpuMilliseconds(run, 30_000))
    );
  };

  /**
   * How many times as long the large run takes as the small one, which masks the same number of characters. A small run
   * counts as 5 ms at least: under that, what else the process does (the threads of its collector) decides the ratio.
   */
  const growth = (mask: (size: number, times: number) => void) =>
    leastOfFive(() => mask(SECURITY_VALUE_MAX_LENGTH, 1)) /
    Math.max(
      leastOfFive(() => mask(SMALL, 8)),
      5
    );

  it.each(SHAPES)('masks %s in linear time', (_name, shape) => {
    const ratio = growth((size, times) => {
      const text = shape(size);
      for (let call = 0; call < 400 * times; call++) {
        safeSecurityEvidenceValue(text);
      }
    });
    // linear is about 1, the square 8
    expect(ratio).toBeLessThan(3);
  });

  it('masks in linear time also in the largest lists', () => {
    const ratio = growth((size, times) => {
      const evidence = new Array(1000).fill(SHAPES[0][1](size));
      const plan = { list: new Array(1000).fill(SHAPES[1][1](size)) };
      for (let call = 0; call < times; call++) {
        safeSecurityEvidenceValue(evidence);
        safeSecurityPlanValue(plan);
      }
    });
    expect(ratio).toBeLessThan(3);
  });
});

describe('security plan values', () => {
  it('keeps an element a plan adds and bounds what is inside it', () => {
    const element = { type: 'length-based', enabled: true, minLength: 14 };
    expect(safeSecurityPlanValue(element)).toEqual(element);
    expect(safeSecurityPlanValue([element, 'x', 1, null])).toEqual([
      element,
      'x',
      1,
      null,
    ]);
  });

  it('masks the user info of a URL and cuts text, lists and objects like evidence', () => {
    const url = ['http://user:canary-token', '@host.example/cb'].join('');
    expect(safeSecurityPlanValue({ uris: [url] })).toEqual({
      uris: ['http://***@host.example/cb'],
    });
    const huge = safeSecurityPlanValue({
      text: 'x'.repeat(100000),
      list: new Array(5000).fill(1),
      [`k${'y'.repeat(100000)}`]: 1,
    }) as Record<string, unknown>;
    expect((huge.text as string).length).toBe(SECURITY_VALUE_MAX_LENGTH);
    expect((huge.list as number[]).length).toBe(1000);
    expect(Object.keys(huge).every((key) => key.length <= 4096)).toBe(true);
    const many = Object.fromEntries(
      Array.from({ length: 5000 }, (_, index) => [`k${index}`, index])
    );
    expect(Object.keys(safeSecurityPlanValue(many) as object)).toHaveLength(
      1000
    );
  });

  it('keeps 8 levels of lists and objects and omits the rest', () => {
    const nest = (levels: number): unknown => {
      let nested: unknown = 'leaf';
      for (let level = 0; level < levels; level++)
        nested = level % 2 ? [nested] : { a: nested };
      return nested;
    };
    expect(JSON.stringify(safeSecurityPlanValue(nest(8)))).toContain('"leaf"');
    expect(JSON.stringify(safeSecurityPlanValue(nest(9)))).not.toContain(
      '"leaf"'
    );
    expect(JSON.stringify(safeSecurityPlanValue(nest(9)))).toContain(
      '[object omitted]'
    );
    expect(JSON.stringify(safeSecurityPlanValue(nest(5000)))).toContain(
      '[object omitted]'
    );
  });

  it('turns what is not data into a marker', () => {
    expect(safeSecurityPlanValue(undefined)).toBeUndefined();
    expect(safeSecurityPlanValue(() => 1)).toBe('[object omitted]');
    expect(safeSecurityPlanValue(7)).toBe(7);
  });
});

describe('the members of an object that it has itself', () => {
  class Holder {
    inherited = 'own field';
    get computed(): string {
      return 'class getter';
    }
  }
  const polluted = (name: string, run: () => void): void => {
    Object.defineProperty(Object.prototype, name, {
      value: 'from the prototype',
      configurable: true,
      writable: true,
      enumerable: false,
    });
    try {
      run();
    } finally {
      delete (Object.prototype as unknown as Record<string, unknown>)[name];
    }
  };

  it('reads a member that the object has as data, whatever its value is', () => {
    const object = { a: 1, b: undefined, c: null, d: false, e: '' };
    expect(
      ['a', 'b', 'c', 'd', 'e'].map((name) => securityOwnMember(object, name))
    ).toEqual([1, undefined, null, false, '']);
    expect(securityOwnMember(new Holder(), 'inherited')).toBe('own field');
    expect(securityOwnMember(Object.create(null), 'x')).toBeUndefined();
  });

  it('reads nothing that the object only inherits, a getter, or what is not an object', () => {
    const withGetter = Object.defineProperty({}, 'g', {
      get: () => {
        throw new Error('called');
      },
      enumerable: true,
    });
    expect(securityOwnMember(withGetter, 'g')).toBeUndefined();
    expect(securityOwnMember(new Holder(), 'computed')).toBeUndefined();
    expect(securityOwnMember(Object.create({ a: 1 }), 'a')).toBeUndefined();
    for (const value of [
      null,
      undefined,
      5,
      'text',
      true,
      () => 1,
      Symbol('s'),
    ])
      expect(securityOwnMember(value, 'a')).toBeUndefined();
    polluted('x', () => {
      expect(securityOwnMember({}, 'x')).toBeUndefined();
      expect(securityOwnMember([], 'x')).toBeUndefined();
      expect(securityOwnMember([], 'length')).toBe(0);
    });
  });

  it('reads no value from the prototype for a getter, whatever Object.prototype holds as a value', () => {
    const called: string[] = [];
    const withGetter = Object.defineProperty({}, 'g', {
      get: () => {
        called.push('g');
        return 'from the getter';
      },
      enumerable: true,
    });
    polluted('value', () => {
      expect(securityOwnMember(withGetter, 'g')).toBeUndefined();
    });
    expect(securityOwnMember(withGetter, 'g')).toBeUndefined();
    expect(called).toEqual([]);
  });

  it('asks only an object: a text or a function has members of its own that are not read', () => {
    expect(securityOwnMember('text', 'length')).toBeUndefined();
    expect(securityOwnMember(() => 1, 'length')).toBeUndefined();
    expect(securityOwnMember(function named() {}, 'name')).toBeUndefined();
    expect(securityOwnMember(Object('text'), 'length')).toBe(4);
  });

  it('asks the object and not its prototype whether it has a member', () => {
    expect(securityHasOwn({ a: undefined }, 'a')).toBe(true);
    expect(securityHasOwn({}, 'a')).toBe(false);
    expect(securityHasOwn(new Holder(), 'computed')).toBe(false);
    expect(securityHasOwn(Object.create({ a: 1 }), 'a')).toBe(false);
    polluted('x', () => {
      expect(securityHasOwn({}, 'x')).toBe(false);
      expect('x' in {}).toBe(true);
    });
  });
});
