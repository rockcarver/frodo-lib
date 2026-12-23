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
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  listAnswer,
  routedTenant,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  chainOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import { ConfigTypeRegistry } from './ConfigTypeRegistry';
import { type PushOutcome } from './OpsTypes';

afterEach(restoreAdapter);

/** The scope of the token: every api that the pushes write to, and the one that reads the ESVs. */
const SCOPE =
  'fr:am:* fr:idm:* fr:iga:* fr:idc:esv:read fr:idc:esv:update fr:idc:telemetry:read fr:idc:cookie-domain:* fr:idc:content-security-policy:*';

const PUSHED = ConfigTypeRegistry.filter(({ push }) => push).map(
  ({ key }) => key
);

/** Every file below a folder, as its path relative to the folder. */
function filesBelow(folder: string, prefix = ''): string[] {
  return readdirSync(join(folder, prefix)).flatMap((name) => {
    const path = prefix === '' ? name : `${prefix}/${name}`;
    return statSync(join(folder, path)).isDirectory()
      ? filesBelow(folder, path)
      : [path];
  });
}

/**
 * The golden files of a type (`src/test/golden/<key>/files`, which every type of the registry has), and a value for every
 * placeholder that they hold themselves.
 */
function goldenOf(key: string) {
  const folder = join(process.cwd(), 'src/test/golden', key, 'files');
  const files: Record<string, string> = Object.fromEntries(
    filesBelow(folder)
      .sort()
      .map((path) => [path, readFileSync(join(folder, path), 'utf8')])
  );
  const env: Record<string, string> = {};
  for (const text of Object.values(files)) {
    for (const [, name] of text.matchAll(/(?<!\\)\$\{([^}]*)\}/g)) {
      env[name.replace(/^BASE64:/, '')] = 'eg==';
    }
  }
  return { files, env };
}

/**
 * The members whose value a placeholder does not make: what names an object (an id is made by a placeholder only for the
 * variables), and a reference to a file, which a placeholder never makes.
 */
const KEPT = ['_id', 'id', 'name', 'uuid', 'file'];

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

/** A tenant that holds the ESVs of the golden files, lists nothing else, and answers every write with what it was sent. */
function tenant(): RoutedTenant {
  const page = { result: [], resultCount: 0, pagedResultsCookie: null };
  const echo = ({ body }: { body: unknown }) => ({
    data: (body ?? {}) as never,
  });
  const made = routedTenant(
    {
      'GET /environment/variables': { data: page },
      'GET /environment/secrets': { data: page },
      'GET /openidm/config/sync': { data: { _id: 'sync', mappings: [] } },
      'GET /openidm/config/ui/themerealm': {
        data: { _id: 'ui/themerealm', realm: { alpha: [] } },
      },
      'GET /openidm/config/managed': {
        data: { _id: 'managed', objects: [] },
      },
      'GET /am/json/realms/root/realms/alpha/realm-config/agents/TrustedJwtIssuer?*':
        listAnswer(),
      'GET /am/json/realms/root/realms/alpha/realm-config/saml2?*':
        listAnswer(),
      'GET /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees?*':
        listAnswer(),
      'GET *': { data: {} },
      'PUT *': echo,
      'POST *': echo,
      'PATCH *': echo,
      'DELETE *': { data: {} },
    },
    { scope: SCOPE }
  );
  made.state.setIsIGA(true);
  // the golden files name ESVs that this tenant does not hold, which is not what is looked at here
  made.state.setAllowUnresolvedEsvPlaceholders(true);
  return made;
}

/** The messages of the outcomes, and of every error below each. */
const told = (outcomes: PushOutcome[]) =>
  outcomes.map(({ id, error }) => ({
    id,
    errors: error
      ? chainOf(error).map((each) => (each as Error).message.split('\n')[0])
      : [],
  }));

/** Push files of a type, and give what became of each object and what the tenant was sent. */
async function push(
  key: string,
  files: Record<string, string>,
  env: Record<string, string>
) {
  const made = tenant();
  made.state.setEnvs(env);
  const { push: pushType } = ConfigTypeRegistry.find(
    (each) => each.key === key
  )!;
  const outcomes = await pushType!({
    reader: readerOf(files),
    state: made.state,
  });
  return {
    outcomes: told(outcomes),
    requests: made.requests(),
    writes: made
      .requests()
      .filter(({ method }) => ['PUT', 'PATCH', 'POST'].includes(method)),
  };
}

describe.each(PUSHED)('the push of %s', (key) => {
  it('sends for placeholders without quotes the requests that it sends for their values', async () => {
    const { files, env } = goldenOf(key);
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

    const literal = await push(key, files, env);
    const filled = await push(key, changed, templated);

    expect(literal.writes.length).toBeGreaterThan(0);
    expect(filled.outcomes).toEqual(literal.outcomes);
    expect(filled.requests).toEqual(literal.requests);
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
      'a member name that is written twice once filled',
      '{"zzPh": ${ZZ_PH}}',
      '{"a": 1, "a": 2}',
      'writes a member name twice in one object once its placeholders are filled',
    ],
  ])(
    'refuses %s in every file, and sends none of its values',
    async (_what, addition, value, message) => {
      const { files, env } = goldenOf(key);
      // the member of the addition goes in front of the first member of every JSON file
      const changed = Object.fromEntries(
        Object.entries(files).map(([path, text]) => [
          path,
          path.endsWith('.json')
            ? text.replace('{', () => `{${addition.slice(1, -1)},`)
            : text,
        ])
      );

      const { outcomes, writes } = await push(key, changed, {
        ...env,
        ZZ_PH: value,
      });

      expect(outcomes.flatMap(({ errors }) => errors).join('\n')).toContain(
        message
      );
      expect(JSON.stringify(writes)).not.toMatch(/zzPh|zzName|zzOther/);
    }
  );
});
