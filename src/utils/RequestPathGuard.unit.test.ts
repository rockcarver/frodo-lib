/**
 * Run tests
 *
 *        npm run test:only RequestPathGuard.unit
 *
 * The rules of the request path guard, on strings: every form that leaves a route, in every position of a path, what the rules
 * leave alone, and the table of routes. The boundary cases of a row are built from the row, so a row that is added to the
 * table is tested by the same code, and a row that no case reaches fails the coverage test. The guard is wired into the
 * instances of the library by `BaseApi.requestPathGuard.unit.test.ts`.
 * Unit test: no recordings, no tenant, no network.
 */
import {
  checkRequestPath,
  REQUEST_PATH_ROWS,
  REQUEST_PATH_RULE_TEXT,
  type RequestPathRow,
  type RequestPathRule,
} from './RequestPathGuard';

const HOST = 'https://openam-matrix.example.com';
const AM = `${HOST}/am/json/realms/root/realms/alpha/realm-config`;
const IDM = `${HOST}/openidm`;
const PROXY = `${IDM}/external/idm/zion-proxy`;

/** The rule that refuses a URL, or null. */
function ruleOf(url: string): RequestPathRule | null {
  return checkRequestPath(url)?.rule ?? null;
}

/** The places where a segment can be in a path. The value goes in as one segment, as a function puts an id into a template. */
const POSITIONS: [string, (segment: string) => string][] = [
  ['the last segment', (s) => `${AM}/scripts/${s}`],
  ['a middle segment', (s) => `${AM}/scripts/${s}/versions`],
  ['the first segment of the path', (s) => `${HOST}/${s}/json/realms`],
  ['an IDM id', (s) => `${IDM}/managed/alpha_user/${s}`],
  [
    'an IDM id behind a remote proxy',
    (s) => `${PROXY}/managed/alpha_user/${s}`,
  ],
  [
    'an id with a query',
    (s) => `${AM}/scripts/${s}?_fields=name&_prettyPrint=true`,
  ],
];

/** Forms that leave a route, with the rule that refuses each. A form is one segment of a path. */
const REFUSED: [string, string, RequestPathRule][] = [
  // a dot segment, in every spelling that a request layer or a server resolves
  ['the parent folder', '..', 'dot-segment'],
  ['the current folder', '.', 'dot-segment'],
  ['the parent folder, escaped', '%2e%2e', 'dot-segment'],
  ['the parent folder, escaped in upper case', '%2E%2E', 'dot-segment'],
  ['the parent folder, half escaped', '.%2e', 'dot-segment'],
  ['the parent folder, half escaped, the other half', '%2e.', 'dot-segment'],
  ['the parent folder, mixed case', '%2E.', 'dot-segment'],
  ['the current folder, escaped', '%2e', 'dot-segment'],
  ['the parent folder with a path parameter', '..;x', 'dot-segment'],
  ['the current folder with a path parameter', '.;x', 'dot-segment'],
  [
    'the escaped parent folder with a path parameter',
    '%2e%2e;x',
    'dot-segment',
  ],
  ['the parent folder with an escaped semicolon', '..%3bx', 'dot-segment'],
  [
    'the parent folder with a blank before the parameter',
    '.. ;x',
    'dot-segment',
  ],
  ['the parent folder with a no-break space', '.. ', 'dot-segment'],
  ['the parent folder padded with escaped blanks', '%20..%20', 'dot-segment'],
  ['the parent folder padded with raw blanks', ' .. ', 'dot-segment'],
  ['the current folder padded with escaped blanks', '%20.%20', 'dot-segment'],
  ['the parent folder escaped twice', '%252e%252e', 'dot-segment'],
  ['the parent folder escaped three times', '%25252e%25252e', 'dot-segment'],
  ['the parent folder, one half escaped twice', '.%252e', 'dot-segment'],
  ['a path with the parent folder in it', 'a/../b', 'dot-segment'],
  ['a path to a managed system object', '../managed/svcacct/x', 'dot-segment'],
  [
    'a path to a managed system object, one level deeper',
    'a/../../managed/svcacct/x',
    'dot-segment',
  ],
  ['the parent folder behind a slash that is escaped', '..%2f', 'dot-segment'],
  [
    'the parent folder in the middle of an escaped path',
    'a%2f..%2fx',
    'dot-segment',
  ],
  [
    'the parent folder in an escaped path, escaped twice',
    'a%252f..%252fx',
    'dot-segment',
  ],
  // a backslash, which a request layer reads as a slash
  ['a backslash path', '..\\managed\\x', 'backslash'],
  ['a backslash inside', 'a\\b', 'backslash'],
  ['an escaped backslash', 'a%5cb', 'backslash'],
  ['an escaped backslash in upper case', 'a%5Cb', 'backslash'],
  ['an escaped backslash, escaped twice', 'a%255cb', 'backslash'],
  ['the parent folder behind an escaped backslash', '..%5c', 'backslash'],
  // a slash that is written as an escape
  ['a slash that is escaped', 'a%2fb', 'encoded-slash'],
  ['a slash that is escaped in upper case', 'a%2Fb', 'encoded-slash'],
  ['a slash that is escaped twice', 'a%252fb', 'encoded-slash'],
  ['a slash that is escaped three times', 'a%25252fb', 'encoded-slash'],
  ['an escaped slash at the end', 'a%2f', 'encoded-slash'],
  ['an escaped slash alone', '%2f', 'encoded-slash'],
  // a control character
  ['a NUL', 'a\u0000b', 'control-character'],
  ['an escaped NUL', 'a%00b', 'control-character'],
  ['an escaped tab', 'a%09b', 'control-character'],
  ['an escaped line feed', 'a%0ab', 'control-character'],
  ['an escaped carriage return', 'a%0Db', 'control-character'],
  ['an escaped DEL', 'a%7fb', 'control-character'],
  ['an escaped unit separator', 'a%1fb', 'control-character'],
  ['a line feed that is escaped twice', 'a%250ab', 'control-character'],
  ['a raw unit separator', 'a\u001fb', 'control-character'],
  ['a raw DEL', 'a\u007fb', 'control-character'],
  ['a tab inside', 'a\tb', 'control-character'],
  ['a line feed inside', 'a\nb', 'control-character'],
  ['a carriage return inside', 'a\rb', 'control-character'],
  ['a tab between the dots', '.\t.', 'control-character'],
  // a fragment
  ['a fragment', 'a#b', 'fragment'],
  ['a fragment alone', '#', 'fragment'],
  ['a fragment before a path', '#/x', 'fragment'],
];

describe('what leaves a route is refused, in every position of a path', () => {
  test.each(
    REFUSED.flatMap(([why, segment, rule]) =>
      POSITIONS.map(([place, build]) => ({ why, segment, rule, place, build }))
    )
  )('$why ($segment) as $place: $rule', ({ segment, rule, build }) => {
    // a form that is a path of its own is refused by the first rule that it meets in the path
    const url = build(segment);
    // a URL that ends with a blank is refused for that, before its path is read
    const expected =
      url.charCodeAt(url.length - 1) <= 0x20 ? 'url-edge-blank' : rule;
    expect(ruleOf(url)).toBe(expected);
  });

  test('the refusal of a segment that holds a slash is a dot, a backslash or a control character', () => {
    for (const [, segment, rule] of REFUSED.filter(([, s]) =>
      s.includes('/')
    )) {
      expect(['dot-segment', 'encoded-slash', rule]).toContain(
        ruleOf(`${AM}/scripts/${segment}`)
      );
    }
  });

  test('the verdict never holds the path, and each rule has a text without a value', () => {
    for (const [, segment] of REFUSED) {
      const verdict = checkRequestPath(`${AM}/scripts/${segment}`);
      expect(verdict).not.toBeNull();
      expect(JSON.stringify(verdict)).not.toContain('scripts');
    }
    for (const text of Object.values(REQUEST_PATH_RULE_TEXT)) {
      expect(text).not.toMatch(/\$\{|%s|example\.com/);
    }
  });

  test('the rule texts name every rule that no row owns', () => {
    expect(Object.keys(REQUEST_PATH_RULE_TEXT).sort()).toEqual(
      [
        'url-edge-blank',
        'control-character',
        'fragment',
        'backslash',
        'dot-segment',
        'encoded-slash',
      ].sort()
    );
  });
});

describe('the edges of a URL', () => {
  test.each([
    ['a blank at the end', `${AM}/scripts/a `],
    ['a blank at the start', ` ${AM}/scripts/a`],
    ['a line feed at the end', `${AM}/scripts/a\n`],
    ['a control character at the start', `\u0001${AM}/scripts/a`],
    ['the parent folder and a blank at the end', `${AM}/scripts/.. `],
  ])('%s is refused', (_why, url) => {
    expect(ruleOf(url)).toBe('url-edge-blank');
  });

  test('a tab or a line feed in the path is refused, in the authority or the query it is not read', () => {
    expect(ruleOf(`${AM}/scripts/a\tb`)).toBe('control-character');
    expect(ruleOf(`${HOST}/am/json\n/x`)).toBe('control-character');
    expect(ruleOf(`${HOST}\t/am/json/x`)).toBeNull();
    expect(ruleOf(`https://user\n:pw@127.0.0.1:3000/am/json/x`)).toBeNull();
    expect(ruleOf(`${HOST}/am/json/x?_queryFilter=a\nb`)).toBeNull();
  });

  test('a tab inside the scheme is refused: the parser deletes it, and the URL is what it makes of it', () => {
    expect(ruleOf('ht\ttp://openam-matrix.example.com/am/json/x')).toBe(
      'control-character'
    );
  });

  test('a tab inside a scheme that is not http is not examined either: the parser reads the scheme that is left', () => {
    expect(ruleOf('ft\ttp://example.com/a/../b')).toBeNull();
    expect(ruleOf('ht\ntps://example.com/a/../b')).toBe('control-character');
  });

  test('the path is read: the authority, the query and the scheme are not, apart from a fragment and a blank at an end of the URL', () => {
    for (const value of ['..', '%2e%2e', 'a%2fb', 'a\\b', '%00', ';x']) {
      expect(ruleOf(`${HOST}/am/json/x?_queryFilter=${value}`)).toBeNull();
    }
    expect(ruleOf(`https://user%2f:pw%5c@127.0.0.1:3000/am/json/x`)).toBeNull();
    expect(ruleOf(`${HOST}:8443/am/json/x`)).toBeNull();
    // a backslash in a query is not a slash
    expect(ruleOf(`${HOST}/am/json/x?a=b\\c`)).toBeNull();
    // the first `?` ends the path: what follows is a query, whatever it holds
    expect(ruleOf(`${AM}/scripts/a?b?c/../d`)).toBeNull();
    expect(ruleOf(`${AM}/scripts/a?b/..`)).toBeNull();
  });

  test('a blank or a control character at the end of the URL is refused after a query too', () => {
    expect(ruleOf(`${AM}/scripts/a?b=c `)).toBe('url-edge-blank');
    expect(ruleOf(`${AM}/scripts/a?b=c\u0001`)).toBe('url-edge-blank');
    expect(ruleOf(` ${AM}/scripts/a?b=c`)).toBe('url-edge-blank');
    // a blank inside the query is not at an end
    expect(ruleOf(`${AM}/scripts/a?b=c d`)).toBeNull();
  });

  test('a fragment is refused wherever it is', () => {
    expect(ruleOf(`${AM}/scripts/a?b#c`)).toBe('fragment');
    expect(ruleOf(`${HOST}/am#x/json`)).toBe('fragment');
    expect(ruleOf(`${HOST}/am/json?x=1#y`)).toBe('fragment');
  });

  test.each([
    ['a scheme that is not http', 'ftp://example.com/a/../b'],
    ['a data URL', 'data:text/plain,a/../b'],
    ['no URL (undefined)', undefined],
    ['no URL (null)', null],
    ['a number', 42],
    ['a boolean', true],
    ['an object that writes no URL', { url: 'https://h/a/../b' }],
    ['an empty array', []],
  ])('%s is not examined', (_why, url) => {
    expect(checkRequestPath(url)).toBeNull();
  });

  // the adapter writes a URL that is not text as `String(url)` (`new URL(value)`), so a value that writes a path that leaves its
  // route is refused as the text is
  test.each([
    [
      'a URL object with an escaped slash',
      () => new URL(`${IDM}/config/a%2fb`),
      'encoded-slash',
    ],
    [
      'a URL object with a parameter on the parent folder',
      () => new URL(`${AM}/scripts/..;x`),
      'dot-segment',
    ],
    [
      'a URL object with three names after config',
      () => new URL(`${IDM}/config/a/b/c`),
      'route-depth',
    ],
    [
      'an object that writes a parent folder',
      () => ({ toString: () => `${AM}/scripts/..;x` }),
      'dot-segment',
    ],
    [
      'an object that writes a backslash',
      () => ({ toString: () => `${AM}/scripts/a\\b` }),
      'backslash',
    ],
    [
      'an object that writes a blank at the end',
      () => ({ toString: () => `${AM}/scripts/a ` }),
      'url-edge-blank',
    ],
    [
      'a function that writes a parent folder',
      () =>
        Object.assign(() => undefined, {
          toString: () => `${AM}/scripts/..;x`,
        }),
      'dot-segment',
    ],
    ['an array of one text', () => [`${AM}/scripts/%2e%2e;x`], 'dot-segment'],
    [
      'an array of two texts, which the adapter joins with a comma',
      () => [`${IDM}/config/a`, '/..;x'],
      'dot-segment',
    ],
  ])('%s is read as the text that it writes', (_why, build, rule) => {
    const value = build();
    expect(checkRequestPath(value)?.rule).toBe(rule);
    // the same text, as text, is refused by the same rule
    expect(ruleOf(String(value))).toBe(rule);
  });

  test('an array is written with a comma between its elements, as String and the adapter write it', () => {
    // the comma makes `..,` a name, so this is allowed; written without the comma it would end in a parent folder
    expect(checkRequestPath([`${IDM}/config/a/..`, ''])).toBeNull();
    expect(ruleOf(`${IDM}/config/a/..,`)).toBeNull();
    expect(ruleOf(`${IDM}/config/a/..`)).toBe('dot-segment');
  });

  test('a value that is not text and writes a good URL is not refused', () => {
    expect(checkRequestPath(new URL(`${IDM}/config/ui/themerealm`))).toBeNull();
    expect(checkRequestPath({ toString: () => `${AM}/scripts/a` })).toBeNull();
    expect(checkRequestPath([`${AM}/scripts/a`])).toBeNull();
  });

  test('the scheme and the host may be in any case, and a backslash after the scheme is a slash', () => {
    expect(ruleOf('HTTPS://Openam-Matrix.example.com/am/json/a/../b')).toBe(
      'dot-segment'
    );
    expect(ruleOf('https:\\\\openam-matrix.example.com\\am\\json\\a')).toBe(
      'backslash'
    );
    expect(ruleOf('https:openam-matrix.example.com/am/json/a/../b')).toBe(
      'dot-segment'
    );
    expect(ruleOf('https:///openam-matrix.example.com/am/json/a/..')).toBe(
      'dot-segment'
    );
  });

  test('three rounds of decoding is the design: a fourth level of escaping is not decoded', () => {
    expect(ruleOf(`${AM}/scripts/%25252e%25252e`)).toBe('dot-segment');
    expect(ruleOf(`${AM}/scripts/%2525252e%2525252e`)).toBeNull();
    expect(ruleOf(`${AM}/scripts/%252525252e%252525252e`)).toBeNull();
  });

  test('backslashes right after the scheme are skipped as slashes, and the authority is never read', () => {
    // the URL parser reads `\` as `/` after a special scheme, so these are the host and nothing else
    expect(ruleOf('http:\\\\host.example.test/ok/x')).toBeNull();
    expect(ruleOf('https:\\host.example.test/ok/x')).toBeNull();
    expect(ruleOf('https:\\\\\\\\host.example.test/ok/x')).toBeNull();
    // and the path after them is read
    expect(ruleOf('https:\\\\host.example.test/ok/..')).toBe('dot-segment');
    expect(ruleOf('https:\\host.example.test\\ok')).toBe('backslash');
  });

  test('an escape from 0x80 to 0xff is not decoded: a byte of UTF-8 is not a character', () => {
    for (let code = 0x80; code <= 0xff; code++) {
      for (const hex of [code.toString(16), code.toString(16).toUpperCase()]) {
        expect([hex, ruleOf(`${AM}/scripts/..%${hex}`)]).toEqual([hex, null]);
        expect([hex, ruleOf(`${AM}/scripts/%${hex}..`)]).toEqual([hex, null]);
      }
    }
    // the ASCII range is decoded, so a blank or a control character that is written as an escape is read as one
    expect(ruleOf(`${AM}/scripts/..%20`)).toBe('dot-segment');
    expect(ruleOf(`${AM}/scripts/%7f`)).toBe('control-character');
  });

  test('a path with no scheme is read as a path', () => {
    expect(ruleOf('/openidm/config/a/../b')).toBe('dot-segment');
    expect(ruleOf('openidm/config/a/b/c')).toBe('route-depth');
    expect(ruleOf('/openidm/config/a')).toBeNull();
  });
});

/** What the rules leave alone: names that a platform has, and forms that no rule may refuse. Each is one segment of a path. */
const LEFT_ALONE: [string, string][] = [
  ['a uuid', '03f4f90e-d1fa-433d-bc67-6349a8a6ca77'],
  ['a name with a dot', 'a.b'],
  ['a name that starts with two dots', '..foo'],
  ['a name that ends with two dots', 'foo..'],
  ['three dots', '...'],
  ['two dots inside', 'a..b'],
  ['a blank inside', 'My Schedule'],
  ['an escaped blank', 'Google%20Test'],
  ['two escaped blanks', 'a%20%20b'],
  ['a user principal name', 'john.doe@example'],
  ['a colon', 'a:b'],
  ['a pair of uuids joined by a colon', 'a3b4:c5d6'],
  ['a distinguished name', 'uid=bjensen,ou=People,dc=example,dc=com'],
  ['a semicolon after a name', 'a;b'],
  ['a name and a path parameter with dots', 'a;..'],
  ['a placeholder', '${x}'],
  ['an escaped percent sign and two digits', '%2541'],
  ['a literal percent sign', '100%'],
  ['a malformed escape', '%zz'],
  ['a format directive', '%s'],
  ['an overlong sequence for a dot', '%c0%ae%c0%ae'],
  ['a multibyte letter, escaped', '%C3%A9'],
  ['the full width dot', '．．'],
  ['the one dot leader', '․․'],
  ['the escaped full width dot', '%EF%BC%8E%EF%BC%8E'],
  ['the escaped full width slash', '%EF%BC%8F'],
  ['a letter with a combining mark', 'é'],
  ['an escaped hash sign', 'a%23b'],
  ['an escaped question mark', 'a%3fb'],
  ['an escaped colon', 'a%3Ab'],
  ['an escaped at sign and equals sign', 'a%40b%3Dc'],
  ['the scope of a package', '@rockcarver'],
  ['a base64 url value', 'aHR0cHM6Ly9leGFtcGxlLmNvbS9tZXRhZGF0YQ'],
  ['a name with a lone surrogate', 'a\ud800b'],
  ['a name with a C1 control', 'a\u0085b'],
  ['a name with a zero width space', 'a​b'],
  ['a hidden escape that is not an escape', '%2'],
  ['an escape that is cut', '%'],
  ['a long name', 'a'.repeat(5000)],
];

describe('what the rules leave alone', () => {
  test.each(
    LEFT_ALONE.flatMap(([why, segment]) =>
      POSITIONS.map(([place, build]) => ({ why, segment, place, build }))
    )
  )('$why as $place', ({ segment, build }) => {
    expect(checkRequestPath(build(segment))).toBeNull();
  });

  test.each([
    ['a trailing slash', `${AM}/applications/`],
    [
      'a trailing slash on a collection of the realm',
      `${HOST}/am/json/realms/root/realms/alpha/sessions/`,
    ],
    [
      'an empty segment of a host that ends with a slash',
      `${HOST}/am//json/realms/root/realms/alpha/realm-config/scripts/a`,
    ],
    [
      'an empty segment of an IDM host that ends with a slash',
      `${HOST}/openidm//managed/alpha_user/x`,
    ],
    [
      'a feature id of four names',
      `${IDM}/feature/audit/activity/watchedFields/wildcard`,
    ],
    [
      'a feature id of one name and an action',
      `${IDM}/feature/groups?_action=validate`,
    ],
    [
      'a managed object and a relationship',
      `${IDM}/managed/alpha_role/03f4f90e-d1fa-433d-bc67-6349a8a6ca77/privileges`,
    ],
    [
      'a system object by its uuid',
      `${IDM}/system/Entra/User/03f4f90e-d1fa-433d-bc67-6349a8a6ca77`,
    ],
    [
      'a system object by two uuids',
      `${IDM}/system/Entra/servicePlan/03f4f90e-d1fa-433d-bc67-6349a8a6ca77:6349a8a6-ca77-433d-bc67-d1fa03f4f90e`,
    ],
    [
      'a system object by its distinguished name',
      `${IDM}/system/OUD/__ACCOUNT__/uid=bjensen,ou=People,dc=example,dc=com`,
    ],
    ['the list of the system objects', `${IDM}/system?_action=CREATE`],
    [
      'the list of the configuration entities',
      `${IDM}/config?_queryFilter=true`,
    ],
    ['an entity of one name', `${IDM}/config/sync`],
    ['an entity of two names', `${IDM}/config/provisioner.openicf/Entra`],
    [
      'an entity of two names with a blank',
      `${IDM}/config/emailTemplate/Google%20Test`,
    ],
    [
      'an entity of two names, wait for it',
      `${IDM}/config/ui/themerealm?waitForCompletion=true`,
    ],
    [
      'an entity behind a remote proxy',
      `${PROXY}/config/endpoint/validateQueryFilter`,
    ],
    [
      'a run of a reconciliation',
      `${IDM}/recon/74f2a555-0000-4000-8000-000000437845-437845`,
    ],
    [
      'a run of a reconciliation and its cancel',
      `${IDM}/recon/74f2a555-437845?_action=cancel`,
    ],
    [
      'a global service with a slash',
      `${HOST}/am/json/global-config/services/federation/common`,
    ],
    [
      'a github release list',
      'https://api.github.com/repos/rockcarver/frodo-cli/releases',
    ],
    [
      'a registry package of a scope',
      'https://registry.npmjs.org/@rockcarver/frodo-cli',
    ],
    [
      'the token endpoint',
      `${HOST}/am/oauth2/realms/root/realms/alpha/access_token`,
    ],
    [
      'an authorize call',
      `${HOST}/am/oauth2/authorize?client_id=x&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2F`,
    ],
    [
      'an environment route',
      `${HOST}/environment/secrets/esv-secret-a/versions/1`,
    ],
    ['a governance route', `${HOST}/iga/governance/workflow/definition/abc`],
    [
      'a port on the host',
      'https://openam-matrix.example.com:8443/am/json/realms/root',
    ],
    [
      'an address with a port and user information',
      'http://user:pw@127.0.0.1:3000/am/json/x',
    ],
  ])('%s is left alone', (_why, url) => {
    expect(checkRequestPath(url)).toBeNull();
  });

  test('the id of a CIMD profile is one encoded segment, and a URL is a good id', () => {
    const id = encodeURIComponent(
      'https://client.example.com/metadata.json?a=b&c=d'
    ).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
    );
    expect(id).toContain('%2F');
    expect(checkRequestPath(`${AM}/agents/CIMDProfile/${id}`)).toBeNull();
    expect(
      checkRequestPath(`${AM}/agents/CIMDProfile/${id}?_fields=*`)
    ).toBeNull();
    expect(
      checkRequestPath(
        `${AM}/agents/CIMDProfile/https%3A%2F%2Fx.example.com%2F%C3%A9%24%26%3D%40%5B%5D%5E%7C`
      )
    ).toBeNull();
  });

  test('a long path costs one pass', () => {
    const MiB = 1024 * 1024;
    const started = process.hrtime.bigint();
    const slashes = `${AM}/scripts/${'a/'.repeat(MiB / 2)}`;
    const blanks = `${AM}/scripts/a${'%20'.repeat(MiB / 3)}b`;
    const spaces = `${AM}/scripts/a${' '.repeat(MiB)}b`;
    const dots = `${AM}/scripts/${'.'.repeat(MiB)}`;
    const escapes = `${AM}/scripts/${'%25'.repeat(MiB / 3)}2e`;
    const empty = `${AM}/scripts/${'/'.repeat(MiB)}`;
    expect(checkRequestPath(slashes)).toBeNull();
    expect(checkRequestPath(blanks)).toBeNull();
    expect(checkRequestPath(spaces)).toBeNull();
    expect(checkRequestPath(dots)).toBeNull();
    expect(checkRequestPath(escapes)).toBeNull();
    expect(checkRequestPath(empty)).toBeNull();
    expect(ruleOf(`${AM}/scripts/${' '.repeat(MiB)}..`)).toBe('dot-segment');
    expect(ruleOf(`${AM}/scripts/${'%20'.repeat(MiB / 3)}..`)).toBe(
      'dot-segment'
    );
    expect(ruleOf(`${AM}/scripts/${'a/'.repeat(MiB / 2)}..`)).toBe(
      'dot-segment'
    );
    // generous: it is a pass over a few megabytes, not a pattern that backtracks
    expect(Number(process.hrtime.bigint() - started) / 1e9).toBeLessThan(30);
  });
});

describe('the routes with a row', () => {
  /** the path of a route of a row, with `names` after it */
  const pathOf = (row: RequestPathRow, names: string[], prefix = IDM) => {
    const base =
      row.at === 'idm'
        ? `${prefix}/${row.match.join('/')}`
        : `${AM}/${row.match.map((m) => (m === '*' ? 'x' : m)).join('/')}`;
    return names.length ? `${base}/${names.join('/')}` : base;
  };
  const names = (count: number) =>
    Array.from({ length: count }, (_, i) => `n${i + 1}`);

  /** the cases of a row: [description, url, expected rule or null], built from the row alone */
  function casesOf(
    row: RequestPathRow
  ): [string, string, RequestPathRule | null][] {
    const cases: [string, string, RequestPathRule | null][] = [];
    if (row.tail) {
      const { max, noEmpty } = row.tail;
      for (const [label, prefix] of [
        ['', IDM],
        [' behind a remote proxy', PROXY],
        [' behind two remote proxies', `${PROXY}/external/idm/other`],
      ] as const) {
        for (let count = 0; count <= max; count++) {
          cases.push([
            `${count} names${label}`,
            pathOf(row, names(count), prefix),
            null,
          ]);
        }
        cases.push([
          `${max + 1} names${label}`,
          pathOf(row, names(max + 1), prefix),
          'route-depth',
        ]);
        cases.push([
          `${max + 1} names${label}, the last one with a parameter`,
          pathOf(row, [...names(max), 'x;y'], prefix),
          'route-depth',
        ]);
        cases.push([
          `${max} names with a parameter${label}`,
          pathOf(
            row,
            max ? [...names(max - 1), `${names(max)[max - 1]};x`] : [],
            prefix
          ),
          null,
        ]);
        cases.push([
          `${max} names, the last one escaped${label}`,
          pathOf(row, max ? [...names(max - 1), 'a%20b'] : [], prefix),
          null,
        ]);
      }
      cases.push([
        'the query is not counted',
        `${pathOf(row, names(row.tail.max))}?a=b/c/d/e`,
        null,
      ]);
      cases.push([
        'a host that ends with a slash',
        pathOf(
          row,
          names(max),
          `${HOST}/openidm/`.replace(/\/$/, '/').slice(0, -1)
        ).replace('/openidm/', '/openidm//'),
        null,
      ]);
      cases.push([
        'a host that ends with a slash, one name more than the maximum',
        pathOf(row, names(max + 1)).replace('/openidm/', '/openidm//'),
        'route-depth',
      ]);
      cases.push([
        'a path parameter on the first segment of the route is the route (a server cuts it off)',
        pathOf(row, names(max + 1)).replace(
          `/${row.match[0]}/`,
          `/${row.match[0]};x/`
        ),
        'route-depth',
      ]);
      cases.push([
        'a path parameter on openidm is openidm',
        pathOf(row, names(max + 1)).replace('/openidm/', '/openidm;x/'),
        'route-depth',
      ]);
      cases.push([
        'the same names, the first segment in another case',
        pathOf(row, names(max + 3)).replace(
          `/${row.match[0]}/`,
          `/${row.match[0].toUpperCase()}/`
        ),
        null,
      ]);
      cases.push([
        'an empty name inside',
        pathOf(row, ['', ...names(Math.max(max - 1, 0))].slice(0, max + 1)),
        noEmpty ? 'route-empty-name' : null,
      ]);
      cases.push([
        'an empty name at the end (a trailing slash)',
        `${pathOf(row, names(max))}/`,
        noEmpty ? 'route-empty-name' : max === 0 ? null : null,
      ]);
      cases.push([
        'one name more than the maximum, with a trailing slash',
        `${pathOf(row, names(max + 1))}/`,
        noEmpty ? 'route-empty-name' : 'route-depth',
      ]);
      cases.push([
        'only an empty name',
        `${pathOf(row, [])}/`,
        noEmpty ? 'route-empty-name' : null,
      ]);
      cases.push([
        'a dot in the tail is still a dot',
        pathOf(row, ['..']),
        'dot-segment',
      ]);
      cases.push([
        'an escaped slash in the tail is still an escaped slash',
        pathOf(row, ['a%2fb']),
        'encoded-slash',
      ]);
      // the row is read from the first `openidm`: a later one is a name
      cases.push([
        'a second openidm is a name',
        `${IDM}/${row.match.join('/')}/${names(max).join('/')}/openidm/${row.match.join('/')}`.replace(
          /\/\/$/,
          ''
        ),
        'route-depth',
      ]);
    }
    // a row reads the names of the path after the escapes are decoded and the part after a `;` is cut off, whatever the way the route
    // is written: `%63onfig` is `config`, `sys%74em` is `system`, `open%69dm` is `openidm`
    const escapeFirst = (name: string) =>
      name === '*' || name === ''
        ? name
        : `%${name.charCodeAt(0).toString(16)}${name.slice(1)}`;
    const escapedRoute = { ...row, match: row.match.map(escapeFirst) };
    if (row.tail) {
      const { max, noEmpty } = row.tail;
      cases.push([
        `${max} names, the segments of the route written with an escape`,
        pathOf(escapedRoute, names(max)),
        null,
      ]);
      cases.push([
        `${max + 1} names, the segments of the route written with an escape`,
        pathOf(escapedRoute, names(max + 1)),
        'route-depth',
      ]);
      if (row.at === 'idm') {
        cases.push([
          `${max + 1} names, openidm written with an escape`,
          pathOf(row, names(max + 1)).replace('/openidm/', '/%6fpenidm/'),
          'route-depth',
        ]);
      }
      cases.push([
        `${max + 1} names, the last one written with an escaped parameter`,
        pathOf(row, [...names(max), 'x%3by']),
        'route-depth',
      ]);
      if (noEmpty) {
        cases.push([
          'a name that is only a parameter',
          pathOf(row, [';x']),
          'route-empty-name',
        ]);
        cases.push([
          'a name that is only a parameter, written with an escape',
          pathOf(row, ['%3bx']),
          'route-empty-name',
        ]);
      }
    }
    if (row.encodedSlash) {
      const { from } = row.encodedSlash;
      const tail = names(from + 1);
      tail[from] = 'a%2fb';
      cases.push([
        'an escaped slash in an allowed position, the segments of the route written with an escape',
        pathOf(escapedRoute, tail),
        null,
      ]);
    }
    if (row.encodedSlash) {
      const { from, to } = row.encodedSlash;
      for (let position = from; position <= to; position++) {
        const tail = names(position + 1);
        tail[position] = 'a%2fb';
        cases.push([
          `an escaped slash at position ${position}`,
          pathOf(row, tail),
          null,
        ]);
      }
      const outside = names(to + 2);
      outside[to + 1] = 'a%2fb';
      cases.push([
        `an escaped slash at position ${to + 1}, behind the allowed ones`,
        pathOf(row, outside),
        'encoded-slash',
      ]);
      cases.push([
        'an escaped parent folder in an allowed position',
        pathOf(row, ['%2e%2e%2fx']),
        'dot-segment',
      ]);
      cases.push([
        'an escaped parent folder alone in an allowed position',
        pathOf(row, ['..%2f']),
        'dot-segment',
      ]);
      cases.push([
        'an escaped backslash in an allowed position',
        pathOf(row, ['a%5cb']),
        'backslash',
      ]);
      cases.push([
        'an escaped control character in an allowed position',
        pathOf(row, ['a%0ab']),
        'control-character',
      ]);
      if (row.match.includes('*'))
        cases.push([
          'an escaped slash in the segment of the route that is not the tail',
          pathOf(
            { ...row, match: row.match.map((m) => (m === '*' ? 'x%2fy' : m)) },
            []
          ),
          'encoded-slash',
        ]);
      if (row.match.includes('*'))
        cases.push([
          'an empty segment is not the * of the route: the row does not apply',
          pathOf(
            { ...row, match: row.match.map((m) => (m === '*' ? '' : m)) },
            ['a%2fb']
          ),
          'encoded-slash',
        ]);
      cases.push([
        'an escaped slash twice escaped, in an allowed position',
        pathOf(row, ['a%252fb']),
        null,
      ]);
    }
    return cases;
  }

  test('the table has rows, each with an id once, a reason and a route', () => {
    expect(REQUEST_PATH_ROWS.length).toBeGreaterThan(0);
    const ids = REQUEST_PATH_ROWS.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const row of REQUEST_PATH_ROWS) {
      expect(row.why).toMatch(/\S/);
      expect(row.match.length).toBeGreaterThan(0);
      expect(row.tail || row.encodedSlash).toBeTruthy();
      expect(row.why).not.toMatch(/\$\{|%s/);
    }
  });

  test('every row has boundary cases: a path that is allowed and a path that is refused', () => {
    for (const row of REQUEST_PATH_ROWS) {
      const cases = casesOf(row);
      expect(cases.some(([, , expected]) => expected === null)).toBe(true);
      expect(cases.some(([, , expected]) => expected !== null)).toBe(true);
      if (row.tail) {
        expect(cases.some(([, , expected]) => expected === 'route-depth')).toBe(
          true
        );
      }
      if (row.encodedSlash) {
        expect(
          cases.some(([, , expected]) => expected === 'encoded-slash')
        ).toBe(true);
      }
    }
  });

  test.each(
    REQUEST_PATH_ROWS.flatMap((row) =>
      casesOf(row).map(([why, url, expected]) => ({
        row: row.id,
        why,
        url,
        expected,
      }))
    )
  )('$row: $why', ({ row, url, expected }) => {
    const verdict = checkRequestPath(url);
    expect(verdict?.rule ?? null).toBe(expected);
    if (expected === 'route-depth' || expected === 'route-empty-name') {
      expect(verdict?.row).toBe(row);
    }
  });

  test('the maximum of every row that has one is what the evidence says', () => {
    const max = (id: string) =>
      REQUEST_PATH_ROWS.find((row) => row.id === id)?.tail?.max;
    expect(max('idm-config')).toBe(2);
    expect(max('idm-recon')).toBe(1);
    expect(max('idm-system')).toBe(3);
  });

  test('a configuration entity is one name or two names, and nothing else', () => {
    for (const [url, expected] of [
      [`${IDM}/config/sync`, null],
      [`${IDM}/config/ui/themerealm`, null],
      [`${IDM}/config/a/b/c`, 'route-depth'],
      [`${IDM}/config//OrgPrivileges`, 'route-empty-name'],
      [`${IDM}/config/`, 'route-empty-name'],
      [`${IDM}/config/a/`, 'route-empty-name'],
      [`${IDM}/config/a//b`, 'route-empty-name'],
      [`${IDM}/config/a/b/`, 'route-empty-name'],
      [`${IDM}/config/a;x/b;y`, null],
      [`${IDM}/config/a;x/b;y/c;z`, 'route-depth'],
      [`${IDM}/config/a%20b/c`, null],
      [`${IDM}/config/a/b%20c/d`, 'route-depth'],
      [`${IDM}/config/../managed/svcacct/x`, 'dot-segment'],
      [`${IDM}/config/a/..`, 'dot-segment'],
      [`${IDM}/config/%2e%2e/managed`, 'dot-segment'],
      [`${PROXY}/config/a/b/c`, 'route-depth'],
      [`${IDM}/external/idm/zion-proxy/config/a/b`, null],
      [`${IDM}/Config/a/b/c`, null],
      [`${IDM}/managed/config/a/b/c`, null],
      [`${HOST}/am/json/config/a/b/c`, null],
    ] as [string, RequestPathRule | null][]) {
      expect([url, ruleOf(url)]).toEqual([url, expected]);
    }
  });

  test('a reconciliation run is at most one name, and a trailing slash is not a name', () => {
    for (const [url, expected] of [
      [`${IDM}/recon`, null],
      [`${IDM}/recon?_action=recon&mapping=a/b/c`, null],
      [`${IDM}/recon/x`, null],
      [`${IDM}/recon/x/`, null],
      [`${IDM}/recon/`, null],
      [`${IDM}/recon/x/y`, 'route-depth'],
      [`${IDM}/recon/x/y/`, 'route-depth'],
      [`${IDM}/recon/../managed/svcacct/x`, 'dot-segment'],
      [`${PROXY}/recon/x/y`, 'route-depth'],
    ] as [string, RequestPathRule | null][]) {
      expect([url, ruleOf(url)]).toEqual([url, expected]);
    }
  });

  test('a system object is at most three names', () => {
    for (const [url, expected] of [
      [`${IDM}/system?_action=CREATE`, null],
      [`${IDM}/system/Entra`, null],
      [`${IDM}/system/Entra?_action=test`, null],
      [`${IDM}/system/Entra/User`, null],
      [`${IDM}/system/Entra/User/id1`, null],
      [`${IDM}/system/Entra/User/id1/`, null],
      [`${IDM}/system/Entra/User/id1/x`, 'route-depth'],
      [`${IDM}/system/Entra/User/a/b`, 'route-depth'],
      [`${IDM}/system/Entra/User/../../managed/svcacct/x`, 'dot-segment'],
    ] as [string, RequestPathRule | null][]) {
      expect([url, ruleOf(url)]).toEqual([url, expected]);
    }
  });

  test('the escaped slash is allowed where the platform needs it, and nowhere else', () => {
    expect(ruleOf(`${AM}/agents/CIMDProfile/a%2fb`)).toBeNull();
    expect(ruleOf(`${AM}/agents/OAuth2Client/a%2fb`)).toBe('encoded-slash');
    expect(ruleOf(`${AM}/agents/CIMDProfile/a/b%2fc`)).toBe('encoded-slash');
    expect(ruleOf(`${AM}/scripts/a%2fb`)).toBe('encoded-slash');
    expect(ruleOf(`${AM}/services/Svc/type%2fx/id%2fy`)).toBeNull();
    expect(ruleOf(`${AM}/services/Sv%2fc`)).toBe('encoded-slash');
    expect(
      ruleOf(`${AM}/services/federation/common/type%2fx/id%2fy`)
    ).toBeNull();
    expect(
      ruleOf(`${HOST}/am/json/global-config/services/s/t%2fa/i%2fb`)
    ).toBeNull();
    expect(ruleOf(`${HOST}/am/json/global-config/services/s/t/i/j/k%2fb`)).toBe(
      'encoded-slash'
    );
    expect(ruleOf(`${AM}/services/s/%2e%2e%2f/i`)).toBe('dot-segment');
  });
});
