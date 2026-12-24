/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPushes.wholeValuePlaceholders
 *
 * What every push of a file set does with a placeholder that stands for a whole value, written without quotes
 * (`"count": ${COUNT}`): it takes it, as the commands did, when its value is one JSON value where a value stands, and then
 * sends the requests that it sends for the value itself. A value that could add or name a member of the file is refused, and so
 * is a placeholder in a member name and a member name that is written twice. The pushes are the real ones, through the registry
 * of the configuration types, on the golden file set of each type, against a tenant that answers each request by its verb and
 * path and keeps the requests.
 *
 * Unit test: the golden files, a made-up tenant, no recordings.
 */
import { restoreAdapter } from '../test/utils/FileSetTestKit';
import {
  goldenFilesOf,
  PUSHED_TYPES,
  pushOfGolden,
} from '../test/utils/GoldenPushKit';

afterEach(restoreAdapter);

/**
 * The member whose value a placeholder does not make: a reference to a file. What names an object is made by a placeholder like
 * any other value.
 */
const KEPT = ['file'];

/**
 * The texts of the answers of the tenant of this test that a value must not be equal to: the push of the managed objects puts a
 * placeholder back for every value of the state that it finds in what it read from the tenant (the import of an IDM config
 * object has always done so), which would turn the answer into a text that is not JSON.
 */
const OF_THE_TENANT = ['_id', 'managed', 'objects'];

/**
 * The text of a file with every value that holds no other value written as a placeholder without quotes, and the values.
 * @param {string} text the text of a golden file
 * @param {Record<string, string>} env where the values of the placeholders are added
 * @returns {string} the text
 */
function withPlaceholders(text: string, env: Record<string, string>): string {
  const marks: [string, string][] = [];
  const mark = (value: unknown): unknown => {
    const name = `PH_${Object.keys(env).length}`;
    env[name] = JSON.stringify(value);
    marks.push([JSON.stringify(`@@${name}@@`), `\${${name}}`]);
    return `@@${name}@@`;
  };
  const walk = (value: unknown, key: string): unknown => {
    if (KEPT.includes(key)) return value;
    // a text that holds a `${` is a placeholder of the golden file itself, or the escaped one that a pull wrote
    if (value === null || typeof value !== 'object') {
      const kept =
        String(value).includes('${') || OF_THE_TENANT.includes(String(value));
      return kept ? value : mark(value);
    }
    return Array.isArray(value)
      ? value.map((child) => walk(child, ''))
      : Object.fromEntries(
          Object.entries(value).map(([name, child]) => [
            name,
            walk(child, name),
          ])
        );
  };
  let written = `${JSON.stringify(walk(JSON.parse(text), ''), null, 2)}\n`;
  for (const [quoted, placeholder] of marks) {
    written = written.replace(quoted, () => placeholder);
  }
  return written;
}

describe.each(PUSHED_TYPES)('the push of %s', (key) => {
  it('sends for placeholders without quotes the requests that it sends for their values', async () => {
    const { files, env } = goldenFilesOf(key);
    const templated = { ...env };
    const changed = Object.fromEntries(
      Object.entries(files).map(([path, text]) => [
        path,
        path.endsWith('.json') ? withPlaceholders(text, templated) : text,
      ])
    );
    // the files do hold placeholders without quotes
    expect(Object.keys(templated).length).toBeGreaterThan(
      Object.keys(env).length
    );

    const literal = await pushOfGolden(key, files, env);
    const filled = await pushOfGolden(key, changed, templated);

    // the tenant answers all that the push of the golden files asks, so that there is something to compare with
    expect(literal.errors).toEqual([]);
    expect(literal.writes.length).toBeGreaterThan(0);
    // the outcomes differ in one way: a folder type names an object whose `_id` is one placeholder by the path of its file
    expect(filled.errors).toEqual(literal.errors);
    expect(filled.outcomes).toHaveLength(literal.outcomes.length);
    expect(filled.requests).toEqual(literal.requests);
  });

  it('takes a file that is one placeholder as a whole, or refuses it in words of its own', async () => {
    const { files, env } = goldenFilesOf(key);
    const filledEnv = { ...env };
    // the value of each placeholder is the text of its file as the push reads it
    const changed = Object.fromEntries(
      Object.entries(files).map(([path, text], index) => {
        if (!path.endsWith('.json')) return [path, text];
        filledEnv[`WHOLE_${index}`] = text
          .replace(/(?<!\\)\$\{[^}]*\}/g, 'eg==')
          .replaceAll('\\\\${', '${');
        return [path, `\${WHOLE_${index}}`];
      })
    );

    const literal = await pushOfGolden(key, files, env);
    const filled = await pushOfGolden(key, changed, filledEnv);

    // a file that refers to a file of its own cannot be one placeholder, and says so; nothing throws by accident
    expect(filled.errors.join('\n')).not.toMatch(
      /Cannot read properties|is not a function|is not iterable/
    );
    if (filled.errors.length === 0) {
      expect(filled.requests).toEqual(literal.requests);
    }
  });

  it.each([
    [
      'a value that is more than one JSON value',
      '{"zzPh": ${ZZ_PH}}',
      '1, "zzOther": 2',
      'holds a placeholder without quotes whose value is not one JSON value',
    ],
    [
      'a placeholder in a member name',
      '{"${ZZ_PH}": 1}',
      'zzName',
      'holds a placeholder in the name of a member',
    ],
    [
      'a placeholder behind a backslash written as an escape in a member name',
      '{"\\u005c${ZZ_PH}": 1}',
      'zzName',
      'holds a placeholder in the name of a member',
    ],
    [
      'a member name that is written twice once filled',
      '{"zzPh": ${ZZ_PH}}',
      '{"a": 1, "a": 2}',
      'writes a member name twice in one object once its placeholders are filled',
    ],
  ])(
    'refuses %s in every file, and sends none of its values',
    async (_what, addition, value, message) => {
      const { files, env } = goldenFilesOf(key);
      // the member of the addition goes in front of the first member of every JSON file
      const changed = Object.fromEntries(
        Object.entries(files).map(([path, text]) => [
          path,
          path.endsWith('.json')
            ? text.replace('{', () => `{${addition.slice(1, -1)},`)
            : text,
        ])
      );

      const { errors, writes } = await pushOfGolden(key, changed, {
        ...env,
        ZZ_PH: value,
      });

      expect(errors.join('\n')).toContain(message);
      expect(JSON.stringify(writes)).not.toMatch(/zzPh|zzName|zzOther/);
    }
  );
});
