/**
 * Run tests
 *
 *        npm run test:only RequestPathGuard.fuzz
 *
 * The request path guard never refuses a valid id. For every route family that the library has, a seeded generator builds
 * 20,000 ids that look legal (letters of both cases, digits, `_ . -`, letters of other scripts, blanks and other punctuation
 * inside a name, names of dots such as `...` and `..foo`, up to two, one or three names where the route has them) and the
 * guard must refuse none of them; a few of them are as long as a megabyte, as the ids that a file of a tenant can hold. The
 * generator is seeded, so a failure is reproduced by the same run. Unit test: no network, no recordings.
 */
import { checkRequestPath } from './RequestPathGuard';

const BASE = 'https://openam-matrix.example.com';
const REALM = `${BASE}/am/json/realms/root/realms/alpha`;

/** a small seeded generator (mulberry32): the same run every time */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(list: readonly T[]): T => list[int(list.length)];
  return { next, int, pick };
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
const PLAIN = [...(LETTERS + DIGITS + '_.-')];
const DIGIT_CHARS = [...DIGITS];
/** letters of other scripts, and a letter with a combining mark */
const UNICODE = [
  'é',
  'ß',
  'ñ',
  'ø',
  'Ж',
  'д',
  'Ω',
  '日',
  '本',
  '語',
  'é',
  'ı',
  'İ',
];
/** characters that a name of a platform can hold and that are not separators of a path */
const PUNCTUATION = [
  ':',
  '@',
  '+',
  '=',
  ',',
  '(',
  ')',
  '~',
  '!',
  '$',
  '&',
  "'",
  '*',
  '[',
  ']',
  '|',
  '^',
  '{',
  '}',
  '<',
  '>',
  '"',
  '€',
];
const BLANKS = [' ', ' ', '　'];

type Generator = ReturnType<typeof generator>;

/** one name that is not `.` or `..`, has no blank at either end and holds no separator */
function name(g: Generator, maxLength = 40): string {
  const length = 1 + g.int(maxLength);
  let text = '';
  for (let i = 0; i < length; i++) {
    const roll = g.int(100);
    if (roll < 70) text += g.pick(PLAIN);
    else if (roll < 80) text += g.pick(UNICODE);
    else if (roll < 87) text += g.pick(PUNCTUATION);
    else if (roll < 93 && i > 0 && i < length - 1) text += g.pick(BLANKS);
    else text += g.pick(DIGIT_CHARS);
  }
  // the name of a dot or two dots is a segment of a path, not a name
  if (text.length <= 4 && /^[\p{Z}\p{Cc}]*\.{1,2}[\p{Z}\p{Cc}]*$/u.test(text))
    text += 'x';
  // a blank at either end, or a `;` that cuts the name to nothing, is not a legal id
  return BLANKS.includes(text[0]) || BLANKS.includes(text[text.length - 1])
    ? `z${text.slice(1, -1)}z`
    : text;
}

/** names of dots that are legal and look like the refused ones */
const DOTTY = [
  '...',
  '....',
  '..foo',
  'foo..',
  'a..b',
  '.hidden',
  '.a.',
  '..a..',
  '...x',
];

function nameOrDotty(g: Generator): string {
  return g.int(25) === 0 ? g.pick(DOTTY) : name(g);
}

const encodeCimd = (id: string) =>
  encodeURIComponent(id).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );

type Family = {
  name: string;
  /** the URL of a request for ids built by the generator */
  url: (g: Generator, long?: number) => string;
};

/** a long name of `size` characters: letters in the middle, blanks inside, no blank at an end */
const longName = (size: number) => {
  const chunk = 'ab cd.ef-gh_IJ KL 12 ';
  return `x${chunk.repeat(Math.ceil(size / chunk.length)).slice(0, size - 2)}y`;
};

const FAMILIES: Family[] = [
  {
    name: 'idm config, one name',
    url: (g, long) =>
      `${BASE}/openidm/config/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'idm config, two names',
    url: (g, long) =>
      `${BASE}/openidm/config/${long ? longName(long) : nameOrDotty(g)}/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'idm config behind a remote proxy',
    url: (g) =>
      `${BASE}/openidm/external/idm/frodo-${g.int(1000)}/config/${nameOrDotty(g)}/${nameOrDotty(g)}`,
  },
  {
    name: 'idm config, host with a trailing slash',
    url: (g) => `${BASE}/openidm//config/${nameOrDotty(g)}/${nameOrDotty(g)}`,
  },
  {
    name: 'idm managed',
    url: (g, long) =>
      `${BASE}/openidm/managed/alpha_user/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'idm managed relationship',
    url: (g) =>
      `${BASE}/openidm/managed/alpha_role/${nameOrDotty(g)}/${g.pick(['members', 'privileges', 'roles'])}`,
  },
  {
    name: 'idm internal role',
    url: (g, long) =>
      `${BASE}/openidm/internal/role/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'idm recon',
    url: (g, long) =>
      `${BASE}/openidm/recon/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'idm system object',
    url: (g, long) =>
      `${BASE}/openidm/system/${nameOrDotty(g)}/${nameOrDotty(g)}/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'idm feature, one to four names',
    url: (g, long) =>
      `${BASE}/openidm/feature/${Array.from({ length: 1 + g.int(4) }, (_, i) => (long && i === 0 ? longName(long) : nameOrDotty(g))).join('/')}`,
  },
  {
    name: 'am realm',
    url: (g, long) =>
      `${REALM}/realm-config/scripts/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'am realm, id then a query',
    url: (g) =>
      `${REALM}/realm-config/authentication/authenticationtrees/trees/${nameOrDotty(g)}?_fields=*&_prettyPrint=true`,
  },
  {
    name: 'am global',
    url: (g, long) =>
      `${BASE}/am/json/global-config/services/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'am global federation service',
    url: (g) =>
      `${BASE}/am/json/global-config/services/federation/${nameOrDotty(g)}`,
  },
  {
    name: 'oauth2 client',
    url: (g, long) =>
      `${BASE}/am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/${long ? longName(long) : nameOrDotty(g)}`,
  },
  {
    name: 'saml2 provider',
    url: (g) =>
      `${REALM}/realm-config/saml2/remote/${Buffer.from(name(g, 60)).toString('base64url')}`,
  },
  {
    name: 'cimd profile id, a URL sent as one encoded segment',
    url: (g, long) =>
      `${REALM}/realm-config/agents/CIMDProfile/${encodeCimd(`https://${name(g, 20).replace(/[ /]/g, 'x')}.example.com/${long ? longName(long) : name(g)}/client.json`)}`,
  },
  {
    name: 'service next descendent, type and id encoded into one segment each',
    url: (g) =>
      `${REALM}/realm-config/services/${g.pick(['CorsService', 'authentication'])}/${encodeURIComponent(`${nameOrDotty(g)}/${name(g, 8)}`)}/${encodeURIComponent(`${name(g, 8)}/${nameOrDotty(g)}`)}`,
  },
  {
    name: 'environment secret',
    url: (g, long) =>
      `${BASE}/environment/secrets/${long ? longName(long) : nameOrDotty(g)}/versions/${1 + g.int(50)}`,
  },
  {
    name: 'governance workflow',
    url: (g, long) =>
      `${BASE}/iga/governance/workflow/definition/${long ? longName(long) : nameOrDotty(g)}`,
  },
  { name: 'log api key', url: (g) => `${BASE}/keys/${nameOrDotty(g)}` },
  {
    name: 'release catalog',
    url: (g) =>
      `https://api.github.com/repos/rockcarver/${nameOrDotty(g)}/releases`,
  },
];

const COUNT = 20000;

describe('the request path guard refuses no id that looks legal', () => {
  test.each(FAMILIES)(
    '$name: $#, 20,000 generated ids, none refused',
    (family) => {
      const g = generator(0x5eed + FAMILIES.indexOf(family));
      const refused: string[] = [];
      for (let i = 0; i < COUNT; i++) {
        const url = family.url(g);
        const verdict = checkRequestPath(url);
        if (verdict && refused.length < 5)
          refused.push(`${verdict.rule}: ${url.slice(0, 200)}`);
        else if (verdict) refused.push('...');
      }
      expect(refused).toEqual([]);
    }
  );

  test.each(FAMILIES)(
    '$name: ids of 1 KiB to 1 MiB, none refused',
    (family) => {
      const g = generator(0xb16 + FAMILIES.indexOf(family));
      for (let size = 1024; size <= 1024 * 1024; size *= 4) {
        const url = family.url(g, size);
        expect(checkRequestPath(url)).toBeNull();
      }
    }
  );

  test('the generator makes names of every kind that it claims to', () => {
    const g = generator(7);
    const sample = Array.from({ length: 5000 }, () => nameOrDotty(g)).join(
      '\n'
    );
    expect(sample).toMatch(/[a-z]/);
    expect(sample).toMatch(/[A-Z]/);
    expect(sample).toMatch(/[0-9]/);
    expect(sample).toMatch(/_/);
    expect(sample).toMatch(/\./);
    expect(sample).toMatch(/-/);
    expect(sample).toMatch(/[é日Ж]/);
    expect(sample).toMatch(/[a-z] [a-z]/);
    expect(sample).toMatch(/\.\.\./);
    expect(sample).toMatch(/:/);
  });

  test('the generator makes a path of every shape that the table has: one to two names, three of a system object, four of a feature', () => {
    const g = generator(11);
    const depth = (family: string) =>
      new Set(
        Array.from({ length: 400 }, () => {
          const f = FAMILIES.find((candidate) =>
            candidate.name.startsWith(family)
          )!;
          return new URL(f.url(g)).pathname.split('/').filter(Boolean).length;
        })
      );
    expect([...depth('idm feature')].sort()).toEqual([3, 4, 5, 6]);
    expect([...depth('idm system object')]).toEqual([5]);
  });

  test('a control check: the ids that the old rule refused and that the generator never makes are refused or left, as the rules say', () => {
    expect(checkRequestPath(`${BASE}/openidm/config/a/../b`)).not.toBeNull();
    expect(checkRequestPath(`${BASE}/openidm/config/a/b/c`)).not.toBeNull();
  });
});
