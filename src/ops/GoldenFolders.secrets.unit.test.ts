/**
 * Run tests
 *
 *        npm run test:only -- src/ops/GoldenFolders.secrets
 *
 * No golden folder holds a secret. A golden folder (`src/test/golden/<type>/`) is committed, so it is read by every person who
 * reads the repository: the entities that a tenant answered and the files that a pull writes for them have made-up values only,
 * and in particular
 * - no member of a JSON Web Key that only a private or a symmetric key has (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, `k`, `priv`), in any
 *   object of any golden file, also inside a text that holds JSON (a `jwkSet` is a text in an answer of the tenant), and
 * - no value in a member of an agent whose name says that it holds a secret (`userpassword`, and every member whose name has
 *   `secret`, `password` or `credential`): in the golden folders of the agents family the member is `null`, absent, or the
 *   `{ "inherited": false }` that the tenant answers for a property that is not set.
 * The walk reads every file of every golden folder, so a folder that is added later is checked without a line here. The walk
 * itself is proved on made-up values, so that it cannot go quiet.
 *
 * Hermetic: it reads the golden folders and nothing else.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const GOLDEN_ROOT = fileURLToPath(new URL('../test/golden', import.meta.url));

/** The golden folders of the agents family: types whose entities are agents, which have a `userpassword` that is never set. */
const AGENT_FAMILY = [
  'agents',
  'aiagents',
  'oauth-cimd-profiles',
  'oauth-issuers',
  'oauth-software-publishers',
];

/** The members of a JSON Web Key that only a private or a symmetric key has. */
const PRIVATE_JWK_MEMBERS = [
  'd',
  'p',
  'q',
  'dp',
  'dq',
  'qi',
  'oth',
  'k',
  'priv',
];

/** The members that hold a secret by their name. */
const SECRET_NAME = /secret|password|credential/i;

/** Whether a property is not set, as a tenant answers it: nothing, `null`, or a writable wrapper without a value. */
const hasNoValue = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (typeof value === 'object' &&
    !Array.isArray(value) &&
    !('value' in (value as object)));

/**
 * What a value holds that a golden must not: the places (as paths) of a private JWK member, and, when asked, of a member whose
 * name says it holds a secret and that has a value. A text that holds JSON is read as the JSON it holds.
 * @param {unknown} value the parsed content of a golden file
 * @param {boolean} byName also look for members whose name says that they hold a secret
 * @param {string} path where the value is, for the report
 * @returns {string[]} the places, each as a path and never the value
 */
function secretsIn(value: unknown, byName: boolean, path = ''): string[] {
  if (typeof value === 'string') {
    // a text that holds JSON, and a text inside a text, down to five levels: the pull reads three, and this is the net under it
    let inside: unknown = value;
    for (let level = 0; level < 5 && typeof inside === 'string'; level += 1) {
      try {
        inside = JSON.parse(inside);
      } catch {
        return [];
      }
    }
    return typeof inside === 'object' && inside !== null
      ? secretsIn(inside, byName, `${path}(text)`)
      : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      secretsIn(item, byName, `${path}[${index}]`)
    );
  }
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([name, member]) => [
    ...(PRIVATE_JWK_MEMBERS.includes(name) ? [`${path}/${name}`] : []),
    ...(byName && SECRET_NAME.test(name) && !hasNoValue(member)
      ? [`${path}/${name}`]
      : []),
    ...secretsIn(member, byName, `${path}/${name}`),
  ]);
}

/** Every file below a folder that ends in `.json`. */
function jsonFilesOf(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return jsonFilesOf(path);
    return name.endsWith('.json') ? [path] : [];
  });
}

describe('the walk proves what it looks for, on made-up values', () => {
  // the members are listed here and not taken from the constant that the walk uses: a member dropped from it must be found missing
  it.each(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k', 'priv'])(
    'finds the JWK member %s, also in a text',
    (member) => {
      expect(
        secretsIn({ keys: [{ kty: 'RSA', [member]: 'x' }] }, false)
      ).toEqual([`/keys[0]/${member}`]);
      expect(
        secretsIn(
          { jwkSet: JSON.stringify({ keys: [{ [member]: 'x' }] }) },
          false
        )
      ).toEqual([`/jwkSet(text)/keys[0]/${member}`]);
    }
  );

  it.each([1, 2, 3, 4])(
    'finds a private member in a text that is a text %i levels deep',
    (levels) => {
      let text = JSON.stringify({ keys: [{ kty: 'RSA', d: 'x' }] });
      for (let level = 1; level < levels; level += 1)
        text = JSON.stringify(text);

      expect(secretsIn({ jwkSet: text }, false)).toEqual([
        '/jwkSet(text)/keys[0]/d',
      ]);
    }
  );

  it('finds a private member in a list of texts and in keys that are a text', () => {
    expect(
      secretsIn({ jwkSet: [JSON.stringify({ kty: 'oct', k: 'x' })] }, false)
    ).toEqual(['/jwkSet[0](text)/k']);
    expect(
      secretsIn({ keys: JSON.stringify([{ kty: 'RSA', qi: 'x' }]) }, false)
    ).toEqual(['/keys(text)[0]/qi']);
  });

  it('finds a member whose name says that it holds a secret and that has a value, in any case', () => {
    expect(
      secretsIn({ a: { userpassword: { inherited: false, value: 'x' } } }, true)
    ).toEqual(['/a/userpassword']);
    expect(
      secretsIn({ clientSecret: 'x', Password: 'x', myCredentials: 'x' }, true)
    ).toEqual(['/clientSecret', '/Password', '/myCredentials']);
  });

  it('lets a property that is not set pass: nothing, null, and a wrapper without a value', () => {
    expect(
      secretsIn(
        {
          userpassword: null,
          password: { inherited: false },
          secret: undefined,
        },
        true
      )
    ).toEqual([]);
  });

  it('does not take the names of a public key or a text that is not JSON for a finding', () => {
    expect(
      secretsIn(
        { kty: 'RSA', n: 'x', e: 'AQAB', note: 'a text', n2: '5' },
        true
      )
    ).toEqual([]);
  });
});

describe('every golden folder', () => {
  const files = jsonFilesOf(GOLDEN_ROOT);

  it('has files to look at', () => {
    expect(files.length).toBeGreaterThan(50);
    expect(
      AGENT_FAMILY.every((folder) =>
        files.some((file) => file.startsWith(join(GOLDEN_ROOT, folder)))
      )
    ).toBe(true);
  });

  it.each(files.map((file) => [relative(GOLDEN_ROOT, file), file]))(
    'holds no member of a private or symmetric JSON Web Key: %s',
    (_name, file) => {
      expect(
        secretsIn(JSON.parse(readFileSync(file, 'utf8')) as unknown, false)
      ).toEqual([]);
    }
  );

  it.each(
    files
      .filter((file) =>
        AGENT_FAMILY.some((folder) =>
          file.startsWith(join(GOLDEN_ROOT, folder))
        )
      )
      .map((file) => [relative(GOLDEN_ROOT, file), file])
  )(
    'of the agents family holds no value in a member that says by its name that it is a secret: %s',
    (_name, file) => {
      expect(
        secretsIn(JSON.parse(readFileSync(file, 'utf8')) as unknown, true)
      ).toEqual([]);
    }
  );
});
