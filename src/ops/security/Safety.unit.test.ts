import { BUILTIN_SECURITY_CATALOGUE } from './Catalogue';
import {
  compileSecurityRegex,
  safeSecurityEvidenceValue,
  safeSecurityPathProblem,
  safeSecurityPlanValue,
  SECURITY_VALUE_MAX_LENGTH,
  securityPathProblem,
  securityRegexProblem,
  securityRegexTest,
} from './Safety';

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

  it('runs every accepted pattern within 1000 ms of CPU time on adversarial 4096-character values', () => {
    const size = SECURITY_VALUE_MAX_LENGTH;
    const values = [
      'a'.repeat(size),
      `${'a'.repeat(size - 1)}!`,
      'ab'.repeat(size / 2),
      ' '.repeat(size),
      '/a'.repeat(size / 2),
      `http://${'x.'.repeat(size / 2 - 4)}`,
      'a'.repeat(size / 2) + 'x'.repeat(size / 2),
    ];
    for (const pattern of accepted) {
      const expression = compileSecurityRegex(pattern);
      for (const value of values) {
        // CPU time of the best of three runs, so that a busy test machine
        // that shares its cores cannot fail the test. The worst accepted
        // pattern takes about 50 ms on a development machine and about a
        // third of a second when the regular expression engine only
        // interprets; a catastrophic pattern takes minutes.
        let best = Infinity;
        for (let attempt = 0; attempt < 3; attempt++) {
          const started = process.cpuUsage();
          securityRegexTest(expression, value);
          const used = process.cpuUsage(started);
          best = Math.min(best, (used.user + used.system) / 1000);
        }
        expect(best).toBeLessThan(1000);
      }
    }
  });

  it('cuts a tested value to 4096 characters before matching', () => {
    const expression = compileSecurityRegex('b$');
    expect(securityRegexTest(expression, `${'a'.repeat(4096)}b`)).toBe(false);
    expect(securityRegexTest(expression, `${'a'.repeat(4095)}b`)).toBe(true);
    expect(securityRegexTest(compileSecurityRegex('^1$'), 1)).toBe(true);
  });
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
      const expression = compileSecurityRegex(pattern);
      for (const value of ['a'.repeat(size), `${'ab'.repeat(size / 2)}`]) {
        let best = Infinity;
        for (let attempt = 0; attempt < 3; attempt++) {
          const started = process.cpuUsage();
          securityRegexTest(expression, value);
          const used = process.cpuUsage(started);
          best = Math.min(best, (used.user + used.system) / 1000);
        }
        expect(best).toBeLessThan(1000);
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
