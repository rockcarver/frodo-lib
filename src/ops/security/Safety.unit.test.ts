import {
  compileSecurityRegex,
  safeSecurityEvidenceValue,
  safeSecurityPathProblem,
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
