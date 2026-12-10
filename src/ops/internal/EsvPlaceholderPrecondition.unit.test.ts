/**
 * Run tests
 *
 *        npm run test:only EsvPlaceholderPrecondition.unit
 *
 * The precondition that refuses the write of script text that names an ESV placeholder, `&{esv.<name>}`, for an ESV that the
 * tenant does not hold (`assertEsvPlaceholdersBeforeWrite`), and the cache of the list of the ESVs that it reads. The two
 * api functions that read the lists are replaced by fakes that count their requests. Unit test: no network, no recordings,
 * no tenant. The names are made up; the marker `MARKER-VALUE` stands for the value of a variable, which must never be shown.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

const getVariablesMock: any = jest.fn();
const getSecretsMock: any = jest.fn();

// The two modules are replaced as a whole and the real ones are not loaded first: the modules that they import reach the ops
// modules that import the precondition, which would then keep the real api functions. The other functions of the two modules
// are only named, because the modules that import them are linked too.
jest.unstable_mockModule('../../api/cloud/VariablesApi', () => ({
  getVariables: getVariablesMock,
  getVariable: jest.fn(),
  putVariable: jest.fn(),
  setVariableDescription: jest.fn(),
  deleteVariable: jest.fn(),
}));
jest.unstable_mockModule('../../api/cloud/SecretsApi', () => ({
  getSecrets: getSecretsMock,
  getSecret: jest.fn(),
  putSecret: jest.fn(),
  setSecretDescription: jest.fn(),
  deleteSecret: jest.fn(),
  getSecretVersions: jest.fn(),
  createNewVersionOfSecret: jest.fn(),
  getVersionOfSecret: jest.fn(),
  setStatusOfVersionOfSecret: jest.fn(),
  deleteVersionOfSecret: jest.fn(),
}));

const { default: StateImpl } = await import('../../shared/State');
const {
  assertEsvPlaceholdersBeforeWrite,
  declareEsvIds,
  ESV_INDEX_TTL_MS,
  forgetEsvIndex,
} = await import('./EsvPlaceholderPrecondition');
const { FrodoError } = await import('../FrodoError');
type State = ReturnType<typeof StateImpl>;

const MARKER = 'MARKER-VALUE';
const NOT_AVAILABLE_TEXT =
  'This operation is not available in PingOne Advanced Identity Cloud.';

/** a page of the answer of the ESV api, with the value in it that the tenant sends for a variable */
const page = (items: object[]) => ({
  result: items,
  resultCount: items.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});
const variable = (id: string, extra: object = {}) => ({
  _id: id,
  valueBase64: Buffer.from(MARKER).toString('base64'),
  value: MARKER,
  description: MARKER,
  loaded: true,
  expressionType: 'string',
  ...extra,
});
const secret = (id: string, extra: object = {}) => ({
  _id: id,
  description: MARKER,
  encoding: 'generic',
  useInPlaceholders: true,
  loaded: true,
  activeVersion: '1',
  ...extra,
});

function answered(status: number, message: string): AxiosError {
  const error = new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST'
  );
  error.config = {
    url: 'https://openam-example.forgeblocks.com/environment/variables',
    method: 'get',
  } as AxiosError['config'];
  error.response = {
    status,
    data: { code: status, message },
  } as AxiosError['response'];
  return error;
}

type Output = { printed: string[]; debugged: string[]; verbose: string[] };

/** a Cloud state with handlers that record what is printed, debugged and said in verbose mode */
function cloudState(
  options: {
    deploymentType?: string | undefined;
    scope?: string;
    host?: string;
  } = {}
): { state: State; output: Output; warnings: string[] } {
  const state = StateImpl({
    host: options.host ?? 'https://openam-example.forgeblocks.com/am',
    ...('deploymentType' in options
      ? { deploymentType: options.deploymentType }
      : { deploymentType: 'cloud' }),
  });
  if (options.scope !== undefined) {
    state.setBearerTokenMeta({
      access_token: 'token',
      scope: options.scope,
      expires: Date.now() + 3600000,
    } as any);
  }
  const output: Output = { printed: [], debugged: [], verbose: [] };
  const warnings: string[] = [];
  state.setPrintHandler((message, type) => {
    output.printed.push(String(message));
    if (type === 'warn') warnings.push(String(message));
  });
  state.setDebugHandler((message) => output.debugged.push(String(message)));
  state.setVerboseHandler((message) => output.verbose.push(String(message)));
  return { state, output, warnings };
}

async function refusal(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the write was not refused');
}

const check = (text: string, state: State) =>
  assertEsvPlaceholdersBeforeWrite({ text, state });

/** every list answers an empty page unless a test says otherwise */
beforeEach(() => {
  jest.restoreAllMocks();
  getVariablesMock.mockReset();
  getSecretsMock.mockReset();
  getVariablesMock.mockImplementation(async () => page([]));
  getSecretsMock.mockImplementation(async () => page([]));
  // the lifetime of the cache is measured with Date.now: each test starts at its own far away time, so that no test sees the cache of another
  startTime += 10 * ESV_INDEX_TTL_MS;
  jest.spyOn(Date, 'now').mockImplementation(() => startTime + elapsed);
  elapsed = 0;
});
afterEach(() => {
  const state = StateImpl({});
  state.setPrintHandler(undefined as any);
  state.setDebugHandler(undefined as any);
  state.setVerboseHandler(undefined as any);
});
let startTime = 1_800_000_000_000;
let elapsed = 0;
const requests = () => ({
  variables: getVariablesMock.mock.calls.length,
  secrets: getSecretsMock.mock.calls.length,
});

describe('a text that needs no ESV makes no request and does not touch the state', () => {
  /** a state that throws when anything is read from it: the check must return before it asks anything */
  const untouchable = new Proxy(
    {},
    {
      get(_target, property) {
        throw new Error(`the state was touched: ${String(property)}`);
      },
    }
  ) as unknown as State;

  test.each([
    ['an empty text', ''],
    ['code', 'var x = 1;\nreturn x;'],
    ['a default', 'var x = "&{esv.example.name|fallback}";'],
    ['an empty default', 'var x = "&{esv.example.name|}";'],
    ['a placeholder inside a default', '&{esv.a|&{esv.b}}'],
    ['other namespaces', '&{openidm.host} &{fqdn} &{am.session.maxtime|120}'],
    ['a bare reference', 'systemEnv.getProperty("esv.example.name")'],
    ['a dollar placeholder', '${esv.example.name}'],
    ['a malformed placeholder', '&{esv.} &{esv.a b} &{ESV.a}'],
  ])('1: %s', async (_label, text) => {
    await expect(check(text, untouchable)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });

  test('2: a placeholder that needs its ESV does ask the state (the proof that the state above would have been touched)', async () => {
    await expect(check('&{esv.example.name}', untouchable)).rejects.toThrow(
      'the state was touched'
    );
  });
});

describe('the override', () => {
  test('3: allows the text without a request, and leaves a debug line that names no value', async () => {
    const { state, output } = cloudState();
    state.setAllowUnresolvedEsvPlaceholders(true);
    await expect(
      check('// &{esv.example.name}', state)
    ).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
    expect(output.debugged).toHaveLength(1);
    expect(output.debugged[0]).toContain('allowed');
    expect(output.printed).toEqual([]);
  });

  test('4: is read from the state that is given, not from another one', async () => {
    const allowed = cloudState();
    allowed.state.setAllowUnresolvedEsvPlaceholders(true);
    const other = cloudState();
    const error = await refusal(check('&{esv.example.name}', other.state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });
});

describe('a placeholder whose ESV exists', () => {
  test('5: a variable lets the write through: one request for each list', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-example-name'), variable('esv-other')])
    );
    const { state, warnings } = cloudState();
    await expect(
      check('// &{esv.example.name}', state)
    ).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
    expect(warnings).toEqual([]);
  });

  test('6: a secret lets the write through', async () => {
    getSecretsMock.mockResolvedValue(page([secret('esv-example-name')]));
    const { state } = cloudState();
    await expect(
      check('x = "&{esv.example.name}"', state)
    ).resolves.toBeUndefined();
  });

  test('7: every placeholder of the text needs its ESV', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    getSecretsMock.mockResolvedValue(page([secret('esv-b')]));
    const { state } = cloudState();
    await expect(
      check('&{esv.a} &{esv.b} &{esv.c|d}', state)
    ).resolves.toBeUndefined();
    const error = await refusal(check('&{esv.a} &{esv.b} &{esv.c}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.c} (id esv-c).'
    );
  });

  test('8: a placeholder with dots maps to an id with hyphens', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a-b-c')]));
    const { state } = cloudState();
    await expect(check('&{esv.a.b.c}', state)).resolves.toBeUndefined();
  });
});

describe('a placeholder whose ESV does not exist', () => {
  test('9: is refused with the code and a fixed text that names the placeholder and the id', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-other')]));
    getSecretsMock.mockResolvedValue(page([secret('esv-another')]));
    const { state } = cloudState();
    const error = await refusal(check('// &{esv.example.name}', state));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
    expect(error.originalErrors).toEqual([]);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('10: an empty list is believed: the answer is "does not exist", not "cannot be read"', async () => {
    const { state } = cloudState();
    const error = await refusal(check('&{esv.example.name}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('11: several are named: the first three with their ids, then how many more', async () => {
    const { state } = cloudState();
    const error = await refusal(
      check('&{esv.a} &{esv.b.c} &{esv.d} &{esv.e} &{esv.f}', state)
    );
    expect(error.message).toBe(
      'Script text names ESVs that do not exist in this tenant: &{esv.a} (id esv-a), &{esv.b.c} (id esv-b-c), &{esv.d} (id esv-d) and 2 more.'
    );
  });

  test('12: a name that is very long is cut', async () => {
    const { state } = cloudState();
    const long = 'x'.repeat(300);
    const error = await refusal(check(`&{esv.${long}}`, state));
    expect(error.message).not.toContain('x'.repeat(130));
    expect(error.message).toContain('...');
    expect(error.message.length).toBeLessThan(400);
  });

  test('12a: a name and an id of the longest length are named whole, one character more and they are cut', async () => {
    const { state } = cloudState();
    // `esv.` and 120 characters is 124 characters, as is the id `esv-` and the same 120
    const whole = 'x'.repeat(120);
    const exact = await refusal(check(`&{esv.${whole}}`, state));
    expect(exact.message).toBe(
      `Script text names an ESV that does not exist in this tenant: &{esv.${whole}} (id esv-${whole}).`
    );
    const over = await refusal(check(`&{esv.${whole}y}`, state));
    expect(over.message).toBe(
      `Script text names an ESV that does not exist in this tenant: &{esv.${whole}...} (id esv-${whole}...).`
    );
  });

  test('13: the message holds no option of a command line, no script name and no host', async () => {
    const { state } = cloudState();
    const unresolvedError = await refusal(check('&{esv.example.name}', state));
    const unverifiedError = await refusal(
      check('&{esv.example.name}', cloudState({ scope: 'fr:am:*' }).state)
    );
    for (const message of [unresolvedError.message, unverifiedError.message]) {
      expect(message).not.toMatch(
        /--|\bfrodo\b|\bcommand\b|\boption\b|openam/i
      );
    }
  });
});

describe('a tenant that is not a Cloud tenant', () => {
  test.each(['classic', 'forgeops'])(
    '14: %s has no ESVs: a notice, the write goes on, no request',
    async (deploymentType) => {
      const { state, warnings } = cloudState({ deploymentType });
      await expect(
        check('// &{esv.example.name}', state)
      ).resolves.toBeUndefined();
      expect(requests()).toEqual({ variables: 0, secrets: 0 });
      expect(warnings).toEqual([
        'Script text names an ESV placeholder (&{esv.example.name}), but this deployment has no ESV API, so it is not verified.',
      ]);
    }
  );

  test('15: the same notice is not printed again for every script of an import', async () => {
    const { state, warnings } = cloudState({ deploymentType: 'classic' });
    await check('&{esv.example.name}', state);
    await check('// again: &{esv.example.name}', state);
    expect(warnings).toHaveLength(1);
    elapsed = ESV_INDEX_TTL_MS + 1;
    await check('&{esv.example.name}', state);
    expect(warnings).toHaveLength(2);
  });

  test('15a: a second script that names other ESVs gets its own notice, and a repeat of the first stays silent', async () => {
    const { state, warnings } = cloudState({ deploymentType: 'forgeops' });
    await check('&{esv.a.b}', state);
    await check('&{esv.c.d}', state);
    await check('&{esv.a.b}', state);
    expect(warnings).toEqual([
      'Script text names an ESV placeholder (&{esv.a.b}), but this deployment has no ESV API, so it is not verified.',
      'Script text names an ESV placeholder (&{esv.c.d}), but this deployment has no ESV API, so it is not verified.',
    ]);
  });

  test('15b: fifty scripts that name fifty other ESVs print fifty notices (accepted: each notice names another ESV)', async () => {
    const { state, warnings } = cloudState({ deploymentType: 'classic' });
    for (let n = 0; n < 50; n++) await check(`&{esv.n${n}}`, state);
    expect(warnings).toHaveLength(50);
    expect(new Set(warnings).size).toBe(50);
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });

  test('16: a deployment type that is not known is not taken for a tenant without ESVs: the ESVs are read', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState({ deploymentType: undefined });
    await expect(check('&{esv.example.name}', state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
    const failing = cloudState({ deploymentType: undefined });
    getVariablesMock.mockRejectedValue(answered(500, 'down'));
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    forgetEsvIndex(failing.state);
    const error = await refusal(check('&{esv.example.name}', failing.state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
  });
});

describe('the scope that reads the ESVs', () => {
  test('17: known to be missing: refused with no request', async () => {
    const { state } = cloudState({ scope: 'fr:am:* fr:idm:*' });
    const error = await refusal(check('&{esv.example.name}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.message).toBe(
      'Script text names an ESV placeholder (&{esv.example.name}), but the ESVs of this tenant cannot be read (scope fr:idc:esv:read not granted), so it is not verified.'
    );
    expect(error.originalErrors).toEqual([]);
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });

  test.each([
    ['the scope itself', 'fr:am:* fr:idc:esv:read'],
    ['a wildcard that covers it', 'fr:idc:esv:*'],
    [
      'the update scope with the read scope',
      'fr:idc:esv:update fr:idc:esv:read',
    ],
  ])('18: %s: the ESVs are read', async (_label, scope) => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState({ scope });
    await expect(check('&{esv.example.name}', state)).resolves.toBeUndefined();
    expect(requests().variables).toBe(1);
  });

  test.each([
    ['no token', undefined],
    ['a token that names no scope', ''],
  ])('19: unknown (%s): the ESVs are read', async (_label, scope) => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState(scope === undefined ? {} : { scope });
    await expect(check('&{esv.example.name}', state)).resolves.toBeUndefined();
    expect(requests().variables).toBe(1);
  });

  test('20: a scope that only looks like it does not cover it', async () => {
    for (const scope of ['fr:idc:esv:update', 'fr:idc:esv:rea', 'fr:idc:*x']) {
      const { state } = cloudState({ scope });
      const error = await refusal(check('&{esv.example.name}', state));
      expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    }
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });
});

describe('a read that fails is not an empty list', () => {
  const FAILURES: [string, () => unknown][] = [
    ['403', () => answered(403, 'Forbidden')],
    ['OPERATION_NOT_AVAILABLE', () => answered(403, NOT_AVAILABLE_TEXT)],
    [
      'INSUFFICIENT_SCOPE after the escalation',
      () => new FrodoError('no scope', null, 'INSUFFICIENT_SCOPE' as any),
    ],
    ['a network error', () => new AxiosError('connect failed', 'ECONNREFUSED')],
    ['a 5xx', () => answered(503, 'Service unavailable')],
  ];

  test.each(FAILURES)(
    '21: %s on both reads: refused as not verified, the cause is kept, both reads were tried',
    async (_label, failure) => {
      getVariablesMock.mockRejectedValue(failure());
      getSecretsMock.mockRejectedValue(failure());
      const { state } = cloudState();
      const error = await refusal(check('&{esv.example.name}', state));
      expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
      expect(error.message).toBe(
        'Script text names an ESV placeholder (&{esv.example.name}), but the ESVs of this tenant cannot be read (read failed), so it is not verified.'
      );
      expect(error.originalErrors).toHaveLength(2);
      expect(requests()).toEqual({ variables: 1, secrets: 1 });
    }
  );

  test('22: the 403 that says "not available" keeps its code in the chain', async () => {
    getVariablesMock.mockRejectedValue(answered(403, NOT_AVAILABLE_TEXT));
    getSecretsMock.mockRejectedValue(answered(403, NOT_AVAILABLE_TEXT));
    const { state } = cloudState();
    const error = await refusal(check('&{esv.example.name}', state));
    expect(error.originalErrors.map((e: any) => e.code)).toEqual([
      'OPERATION_NOT_AVAILABLE',
      'OPERATION_NOT_AVAILABLE',
    ]);
  });

  test.each([
    ['a body that is not a page', {}],
    ['an empty text', ''],
    ['a login page', '<html>login</html>'],
    ['a result that is not a list', { result: 'x' }],
    [
      'a page with a cookie, which says that it is cut',
      {
        ...page([variable('esv-example-name')]),
        pagedResultsCookie: 'abc',
      },
    ],
    [
      'a page with results remaining',
      {
        ...page([variable('esv-example-name')]),
        remainingPagedResults: 5,
      },
    ],
  ])('23: %s is not a list: refused as not verified', async (_label, body) => {
    getVariablesMock.mockResolvedValue(body);
    getSecretsMock.mockResolvedValue(body);
    const { state } = cloudState();
    const error = await refusal(check('&{esv.example.name}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.originalErrors).toHaveLength(2);
  });

  test('24: the secrets cannot be read, the variable is found: the write goes on', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    const { state } = cloudState();
    await expect(check('&{esv.example.name}', state)).resolves.toBeUndefined();
  });

  test('25: the variables cannot be read, the secret is found: the write goes on', async () => {
    getVariablesMock.mockRejectedValue(answered(500, 'down'));
    getSecretsMock.mockResolvedValue(page([secret('esv-example-name')]));
    const { state } = cloudState();
    await expect(check('&{esv.example.name}', state)).resolves.toBeUndefined();
  });

  test('26: one list cannot be read and the other does not hold the id: not verified, and it says which list', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-other')]));
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    const first = cloudState();
    const secretsDown = await refusal(
      check('&{esv.example.name}', first.state)
    );
    expect(secretsDown.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(secretsDown.message).toContain(
      'the list of secrets could not be read'
    );
    expect(secretsDown.originalErrors).toHaveLength(1);

    getVariablesMock.mockRejectedValue(answered(500, 'down'));
    getSecretsMock.mockResolvedValue(page([secret('esv-other')]));
    const second = cloudState();
    const variablesDown = await refusal(
      check('&{esv.example.name}', second.state)
    );
    expect(variablesDown.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(variablesDown.message).toContain(
      'the list of variables could not be read'
    );
  });

  test('26a: a name that types a hyphen is reported as not verified while the lists cannot be read; the sentence that names the form comes once they were read', async () => {
    getVariablesMock.mockRejectedValue(answered(500, 'down'));
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    const { state } = cloudState();
    const bothDown = await refusal(check('&{esv.a-b}', state));
    expect(bothDown.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(bothDown.message).not.toContain('documented form');
    // one list down, the other holds an ESV of that id: still not verified
    getVariablesMock.mockResolvedValue(page([variable('esv-a-b')]));
    forgetEsvIndex(state);
    const oneDown = await refusal(check('&{esv.a-b}', state));
    expect(oneDown.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(oneDown.message).not.toContain('documented form');
    // the scope is known to be missing: not verified, with no request
    const before = requests();
    const noScope = cloudState({ scope: 'fr:am:*' });
    const scoped = await refusal(check('&{esv.a-b}', noScope.state));
    expect(scoped.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(requests()).toEqual(before);
    // both lists were read: the sentence that names the form
    getSecretsMock.mockResolvedValue(page([]));
    forgetEsvIndex(state);
    const read = await refusal(check('&{esv.a-b}', state));
    expect(read.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(read.message).toContain("'-' in the name");
  });

  test('27: with one list unreadable, a placeholder that is found does not hide one that is not', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    const { state } = cloudState();
    const error = await refusal(check('&{esv.a} &{esv.b}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.message).toContain('&{esv.b}');
    expect(error.message).not.toContain('&{esv.a}');
  });
});

describe('notices', () => {
  test('28: an ESV that exists but is not applied yet is a notice, not a refusal', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-example-name', { loaded: false })])
    );
    const { state, warnings } = cloudState();
    await expect(check('&{esv.example.name}', state)).resolves.toBeUndefined();
    expect(warnings).toEqual([
      'ESV esv-example-name exists but is not applied yet; the placeholder resolves after the next apply.',
    ]);
  });

  test('30: a notice is printed once for the scripts of one import, and again after the lifetime', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-example-name', { loaded: false })])
    );
    const { state, warnings } = cloudState();
    await check('&{esv.example.name}', state);
    await check('// &{esv.example.name} again', state);
    expect(warnings).toHaveLength(1);
    elapsed = ESV_INDEX_TTL_MS + 1;
    await check('&{esv.example.name}', state);
    expect(warnings).toHaveLength(2);
  });

  test('30b: a notice is printed again when the clock went backwards', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-a', { loaded: false })])
    );
    const { state, warnings } = cloudState();
    await check('&{esv.a}', state);
    elapsed = -1;
    await check('&{esv.a}', state);
    expect(warnings).toHaveLength(2);
  });

  test('30a: every ESV that is not applied yet gets its own notice', async () => {
    getVariablesMock.mockResolvedValue(
      page([
        variable('esv-a', { loaded: false }),
        variable('esv-b', { loaded: false }),
      ])
    );
    const { state, warnings } = cloudState();
    await check('&{esv.a} &{esv.b}', state);
    expect(warnings).toEqual([
      'ESV esv-a exists but is not applied yet; the placeholder resolves after the next apply.',
      'ESV esv-b exists but is not applied yet; the placeholder resolves after the next apply.',
    ]);
    // within the lifetime neither is printed again
    await check('&{esv.a} &{esv.b}', state);
    expect(warnings).toHaveLength(2);
  });

  test('30c: fifty scripts that name fifty ESVs that are not applied yet print fifty notices within the lifetime (accepted: each notice names another ESV)', async () => {
    const ids = Array.from({ length: 50 }, (_, n) => `esv-n${n}`);
    getVariablesMock.mockResolvedValue(
      page(ids.map((id) => variable(id, { loaded: false })))
    );
    const { state, warnings } = cloudState();
    for (let n = 0; n < 50; n++) await check(`&{esv.n${n}}`, state);
    expect(warnings).toHaveLength(50);
    expect(new Set(warnings).size).toBe(50);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('31: an ESV that is applied, and a secret that the list does not say anything about, give no notice', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    getSecretsMock.mockResolvedValue(
      page([{ _id: 'esv-b', description: 'x' }])
    );
    const { state, warnings } = cloudState();
    await check('&{esv.a} &{esv.b}', state);
    expect(warnings).toEqual([]);
  });

  test('32: no notice is printed for a text that is refused', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-a', { loaded: false })])
    );
    const { state, warnings } = cloudState();
    await refusal(check('&{esv.a} &{esv.b}', state));
    expect(warnings).toEqual([]);
  });
});

describe('the ESV of a placeholder is the one of the documented mapping, and no other spelling of it', () => {
  // the ids that the tenant holds are in the variables list; each row is a placeholder and what becomes of it
  test.each([
    ['dots are hyphens', '&{esv.a.b}', 'esv-a-b', true],
    ['an underscore is kept as it is', '&{esv.a_b}', 'esv-a_b', true],
    ['upper case is kept as it is', '&{esv.A.B}', 'esv-A-B', true],
    [
      'a dot of the name is not an underscore of the id',
      '&{esv.a.b}',
      'esv-a_b',
      false,
    ],
    [
      'an underscore of the name is not a hyphen of the id',
      '&{esv.a_b}',
      'esv-a-b',
      false,
    ],
    [
      'upper case of the name is not lower case of the id',
      '&{esv.A.B}',
      'esv-a-b',
      false,
    ],
    [
      'lower case of the name is not upper case of the id',
      '&{esv.a.b}',
      'esv-A-B',
      false,
    ],
    [
      'a hyphen that is typed in the name is not a dot',
      '&{esv.a-b}',
      'esv-a-b',
      false,
    ],
  ])('33: %s: %s with the ESV %s', async (_label, text, id, passes) => {
    getVariablesMock.mockResolvedValue(page([variable(id)]));
    const { state } = cloudState();
    if (passes) {
      await expect(check(text, state)).resolves.toBeUndefined();
    } else {
      const error = await refusal(check(text, state));
      expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    }
  });

  test('34: a refusal for a spelling names the ESV with the similar name, by id', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a_b')]));
    getSecretsMock.mockResolvedValue(page([secret('esv-C-D')]));
    const { state } = cloudState();
    const error = await refusal(
      check('&{esv.a.b} &{esv.c.d} &{esv.x.y}', state)
    );
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Script text names ESVs that do not exist in this tenant: &{esv.a.b} (id esv-a-b; an ESV with a similar name exists: esv-a_b), &{esv.c.d} (id esv-c-d; an ESV with a similar name exists: esv-C-D), &{esv.x.y} (id esv-x-y).'
    );
  });

  test('34a: the hint names the first of the ESVs that are alike, the variables before the secrets, and never a value', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-a_b'), variable('esv-A-B')])
    );
    getSecretsMock.mockResolvedValue(page([secret('esv-a-B')]));
    const { state } = cloudState();
    const error = await refusal(check('&{esv.a.b}', state));
    expect(error.message).toContain(
      'an ESV with a similar name exists: esv-a_b)'
    );
    expect(error.message).not.toContain('esv-A-B');
    expect(error.message).not.toContain('esv-a-B');
    expect(error.message).not.toContain(MARKER);
    // the secrets are the hint when the variables hold nothing that is alike
    getVariablesMock.mockResolvedValue(page([]));
    forgetEsvIndex(state);
    const second = await refusal(check('&{esv.a.b}', state));
    expect(second.message).toContain(
      'an ESV with a similar name exists: esv-a-B)'
    );
  });

  test('34c: the id of the ESV that is named as a hint is cut like any other id', async () => {
    // the placeholder and the ESV differ in the case only, and the ids are 130 characters long
    getVariablesMock.mockResolvedValue(
      page([variable(`esv-${'Q'.repeat(126)}`)])
    );
    const { state } = cloudState();
    const error = await refusal(check(`&{esv.${'q'.repeat(126)}}`, state));
    expect(error.message).toContain(
      `an ESV with a similar name exists: esv-${'Q'.repeat(120)}...)`
    );
    expect(error.message).not.toContain('Q'.repeat(121));
  });

  test('34b: no hint when no ESV is alike', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-c-d')]));
    const { state } = cloudState();
    const error = await refusal(check('&{esv.a.b}', state));
    expect(error.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.a.b} (id esv-a-b).'
    );
  });

  test('35: a hyphen that is typed in the name is refused with a text that names the form, and an ESV of that id is named as a hint', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a-b')]));
    const { state } = cloudState();
    const error = await refusal(check('// &{esv.a-b}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      "Script text names a placeholder with a '-' in the name, which is not the documented form (each '-' of an ESV id is a '.' in the name, as &{esv.a.b} for esv-a-b): &{esv.a-b} (an ESV with a similar name exists: esv-a-b)."
    );
    // with no ESV at all the form is named all the same, with no hint
    getVariablesMock.mockResolvedValue(page([]));
    const none = await refusal(check('&{esv.a-b}', cloudState().state));
    expect(none.message).toBe(
      "Script text names a placeholder with a '-' in the name, which is not the documented form (each '-' of an ESV id is a '.' in the name, as &{esv.a.b} for esv-a-b): &{esv.a-b}."
    );
  });

  test('35a: the documented form and the typed hyphen of the same ESV are told apart in one text, and each message part says its own', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a-b')]));
    const { state } = cloudState();
    await expect(check('&{esv.a.b}', state)).resolves.toBeUndefined();
    const error = await refusal(check('&{esv.a.b} &{esv.a-b} &{esv.c}', state));
    expect(error.message).toBe(
      "Script text names an ESV that does not exist in this tenant: &{esv.c} (id esv-c). Script text names a placeholder with a '-' in the name, which is not the documented form (each '-' of an ESV id is a '.' in the name, as &{esv.a.b} for esv-a-b): &{esv.a-b} (an ESV with a similar name exists: esv-a-b)."
    );
  });

  test('35c: several names that type a hyphen are told in the plural, with no ids', async () => {
    const { state } = cloudState();
    const error = await refusal(check('&{esv.a-b} &{esv.c-d}', state));
    expect(error.message).toBe(
      "Script text names placeholders with a '-' in the name, which is not the documented form (each '-' of an ESV id is a '.' in the name, as &{esv.a.b} for esv-a-b): &{esv.a-b}, &{esv.c-d}."
    );
  });

  test('35b: a typed hyphen with a default is not needed, as any placeholder with a default', async () => {
    const { state } = cloudState();
    await expect(check('&{esv.a-b|x}', state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });
});

describe('a secret that is not allowed in placeholders', () => {
  test('29: is refused, with a text of its own', async () => {
    getSecretsMock.mockResolvedValue(
      page([secret('esv-example-name', { useInPlaceholders: false })])
    );
    const { state, warnings } = cloudState();
    const error = await refusal(check('&{esv.example.name}', state));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'ESV esv-example-name exists but is a secret that is not allowed in placeholders.'
    );
    expect(error.originalErrors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test('29a: several are named, and one that is allowed does not make it a refusal of its own', async () => {
    getSecretsMock.mockResolvedValue(
      page([
        secret('esv-a', { useInPlaceholders: false }),
        secret('esv-b', { useInPlaceholders: false }),
        secret('esv-c', { useInPlaceholders: true }),
      ])
    );
    const { state } = cloudState();
    await expect(check('&{esv.c}', state)).resolves.toBeUndefined();
    const error = await refusal(check('&{esv.a} &{esv.b} &{esv.c}', state));
    expect(error.message).toBe(
      'ESVs esv-a, esv-b exist but are secrets that are not allowed in placeholders.'
    );
  });

  test('29b: a text that names one of them and an ESV that does not exist gets one message with both', async () => {
    getSecretsMock.mockResolvedValue(
      page([secret('esv-a', { useInPlaceholders: false })])
    );
    const { state } = cloudState();
    const error = await refusal(check('&{esv.a} &{esv.b}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.b} (id esv-b). ESV esv-a exists but is a secret that is not allowed in placeholders.'
    );
  });

  test('29c: a restricted secret with a default is not looked at, and a list that cannot be read does not hide the refusal', async () => {
    getSecretsMock.mockResolvedValue(
      page([secret('esv-a', { useInPlaceholders: false })])
    );
    const { state } = cloudState();
    await expect(check('&{esv.a|x}', state)).resolves.toBeUndefined();
    // a list that could not be read does not hide the refusal of the other
    getVariablesMock.mockRejectedValue(answered(500, 'down'));
    forgetEsvIndex(state);
    const error = await refusal(check('&{esv.a}', state));
    expect(error.message).toBe(
      'ESV esv-a exists but is a secret that is not allowed in placeholders.'
    );
  });

  test('29e: a variable with the same id hides a restricted secret, because the variables are looked at first (whether the platform allows the same id twice is not measured)', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    getSecretsMock.mockResolvedValue(
      page([secret('esv-a', { useInPlaceholders: false })])
    );
    const { state } = cloudState();
    await expect(check('&{esv.a}', state)).resolves.toBeUndefined();
    // the same secret with no variable of its id is refused
    getVariablesMock.mockResolvedValue(page([]));
    forgetEsvIndex(state);
    const error = await refusal(check('&{esv.a}', state));
    expect(error.message).toBe(
      'ESV esv-a exists but is a secret that is not allowed in placeholders.'
    );
  });

  test.each([
    ['absent', undefined],
    ['null', null],
    ['the text "false"', 'false'],
    ['the number 0', 0],
  ])(
    '29f: a flag that is %s is not the boolean false: the secret counts as allowed',
    async (_label, flag) => {
      getSecretsMock.mockResolvedValue(
        page([secret('esv-a', { useInPlaceholders: flag })])
      );
      const { state, warnings } = cloudState();
      await expect(check('&{esv.a}', state)).resolves.toBeUndefined();
      expect(warnings).toEqual([]);
    }
  );

  test('29d: an ESV that is not applied yet is a notice, also when it is a secret that is allowed', async () => {
    getSecretsMock.mockResolvedValue(
      page([secret('esv-a', { loaded: false, useInPlaceholders: true })])
    );
    const { state, warnings } = cloudState();
    await expect(check('&{esv.a}', state)).resolves.toBeUndefined();
    expect(warnings).toEqual([
      'ESV esv-a exists but is not applied yet; the placeholder resolves after the next apply.',
    ]);
  });
});

describe('the value of a variable is never shown', () => {
  /** every text that the check produced: the output of the three handlers and what an error holds */
  function everything(state: { output: Output }, error?: any): string {
    const parts = [
      ...state.output.printed,
      ...state.output.debugged,
      ...state.output.verbose,
    ];
    if (error) {
      parts.push(
        error.message,
        error.getCombinedMessage?.() ?? '',
        error.toString(),
        String(error.stack),
        JSON.stringify(error),
        JSON.stringify(error.originalErrors)
      );
    }
    return parts.join('\n');
  }

  test('35: the detector finds the marker where it is, so that "not found" means something', () => {
    const leaking = {
      output: { printed: [`value is ${MARKER}`], debugged: [], verbose: [] },
    };
    expect(everything(leaking)).toContain(MARKER);
    const error = new FrodoError(`x ${MARKER}`, null);
    expect(
      everything({ output: { printed: [], debugged: [], verbose: [] } }, error)
    ).toContain(MARKER);
  });

  test.each([
    [
      'found',
      () => {
        getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
      },
      '&{esv.a}',
      false,
    ],
    [
      'found, not applied, with a notice',
      () => {
        getVariablesMock.mockResolvedValue(
          page([variable('esv-a', { loaded: false })])
        );
      },
      '&{esv.a}',
      false,
    ],
    [
      'a similar spelling, which the refusal names by id',
      () => {
        getVariablesMock.mockResolvedValue(page([variable('esv-a-b')]));
      },
      '&{esv.A_B}',
      true,
    ],
    [
      'a secret that is not allowed in placeholders',
      () => {
        getSecretsMock.mockResolvedValue(
          page([secret('esv-a', { useInPlaceholders: false })])
        );
      },
      '&{esv.a}',
      true,
    ],
    [
      'missing',
      () => {
        getVariablesMock.mockResolvedValue(page([variable('esv-other')]));
        getSecretsMock.mockResolvedValue(page([secret('esv-other2')]));
      },
      '&{esv.a}',
      true,
    ],
    [
      'the other list cannot be read',
      () => {
        getVariablesMock.mockResolvedValue(page([variable('esv-other')]));
        getSecretsMock.mockRejectedValue(answered(500, 'down'));
      },
      '&{esv.a}',
      true,
    ],
    [
      'the variables answer a page that is cut, with the values in it',
      () => {
        getVariablesMock.mockResolvedValue({
          ...page([variable('esv-other')]),
          pagedResultsCookie: 'abc',
        });
      },
      '&{esv.a}',
      true,
    ],
    [
      'the variables answer something that is not a page, with the value in it',
      () => {
        getVariablesMock.mockResolvedValue({ result: MARKER });
      },
      '&{esv.a}',
      true,
    ],
  ])('36: %s', async (_label, arrange, text, refused) => {
    (arrange as () => void)();
    const run = cloudState();
    let error: any;
    try {
      await check(text as string, run.state);
    } catch (caught) {
      error = caught;
    }
    expect(Boolean(error)).toBe(refused);
    expect(everything(run, error)).not.toContain(MARKER);
    expect(everything(run, error)).not.toContain(
      Buffer.from(MARKER).toString('base64')
    );
  });
});

describe('the list of the ESVs is cached', () => {
  test('37: a second text within the lifetime makes no request', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state } = cloudState();
    await check('&{esv.a}', state);
    elapsed = ESV_INDEX_TTL_MS - 1;
    await check('// &{esv.a}', state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('38: after the lifetime the lists are read again', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state } = cloudState();
    await check('&{esv.a}', state);
    elapsed = ESV_INDEX_TTL_MS;
    await check('&{esv.a}', state);
    expect(requests()).toEqual({ variables: 2, secrets: 2 });
  });

  test('38a: a clock that went backwards does not keep a list that was read at a later time', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state } = cloudState();
    await check('&{esv.a}', state);
    elapsed = -1;
    await check('&{esv.a}', state);
    expect(requests()).toEqual({ variables: 2, secrets: 2 });
  });

  test('39: an ESV that was created in the meantime is seen after the lifetime', async () => {
    const { state } = cloudState();
    await refusal(check('&{esv.new}', state));
    getVariablesMock.mockResolvedValue(page([variable('esv-new')]));
    await refusal(check('&{esv.new}', state));
    elapsed = ESV_INDEX_TTL_MS + 1;
    await expect(check('&{esv.new}', state)).resolves.toBeUndefined();
  });

  test('40: forgetEsvIndex makes the next text read the lists again', async () => {
    const { state } = cloudState();
    await refusal(check('&{esv.new}', state));
    getVariablesMock.mockResolvedValue(page([variable('esv-new')]));
    forgetEsvIndex(state);
    await expect(check('&{esv.new}', state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 2, secrets: 2 });
  });

  test('41: forgetEsvIndex of one state leaves the list of another state alone', async () => {
    const first = cloudState();
    const second = cloudState();
    await refusal(check('&{esv.new}', first.state));
    await refusal(check('&{esv.new}', second.state));
    expect(requests().variables).toBe(2);
    forgetEsvIndex(first.state);
    await refusal(check('&{esv.new}', second.state));
    expect(requests().variables).toBe(2);
    await refusal(check('&{esv.new}', first.state));
    expect(requests().variables).toBe(3);
  });

  test('41a: forgetEsvIndex never throws, also for a state that has no usable host (it runs in the finally of the write of an ESV and must not replace the error of the write)', () => {
    const noHost = StateImpl({});
    expect(() => forgetEsvIndex(noHost)).not.toThrow();
    const badHost = StateImpl({ host: 'not a url' });
    expect(() => forgetEsvIndex(badHost)).not.toThrow();
  });

  test('42: two texts that are checked at the same time share one read', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state } = cloudState();
    await Promise.all(
      Array.from({ length: 20 }, (_unused, i) =>
        check(`// ${i} &{esv.a}`, state)
      )
    );
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('43: a failed read is kept for the same time, so that a long import does not send a failing request for every script', async () => {
    getVariablesMock.mockRejectedValue(answered(500, 'down'));
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    const { state } = cloudState();
    for (let i = 0; i < 5; i++) {
      const error = await refusal(check(`// ${i} &{esv.a}`, state));
      expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    }
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
    // the tenant is back: the next read, after the lifetime, sees it
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    getSecretsMock.mockResolvedValue(page([]));
    elapsed = ESV_INDEX_TTL_MS + 1;
    await expect(check('&{esv.a}', state)).resolves.toBeUndefined();
  });

  test('44: an instance that is pointed at another host does not use the list of the first one', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state } = cloudState();
    await check('&{esv.a}', state);
    getVariablesMock.mockResolvedValue(page([]));
    state.setHost('https://openam-another.forgeblocks.com/am');
    const error = await refusal(check('&{esv.a}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(requests().variables).toBe(2);
  });

  test('45: a text that needs no ESV, and the override, leave the cache as it is', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state } = cloudState();
    await check('&{esv.a}', state);
    await check('var x = 1;', state);
    state.setAllowUnresolvedEsvPlaceholders(true);
    await check('&{esv.zzz}', state);
    state.setAllowUnresolvedEsvPlaceholders(false);
    await check('&{esv.a}', state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });
});

describe('the ids that the payload of an import defines', () => {
  test('46: a declared id counts as present, with no request, until it is released', async () => {
    const { state } = cloudState();
    const release = declareEsvIds(state, ['esv-a', 'esv-b-c']);
    await expect(check('&{esv.a} &{esv.b.c}', state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
    release();
    const error = await refusal(check('&{esv.a}', state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('47: a placeholder that is not declared is still checked', async () => {
    const { state } = cloudState();
    declareEsvIds(state, ['esv-a']);
    const error = await refusal(check('&{esv.a} &{esv.b}', state));
    expect(error.message).toContain('&{esv.b}');
    expect(error.message).not.toContain('&{esv.a}');
  });

  test('48: it counts for the state that declared it and for no other', async () => {
    const first = cloudState();
    const second = cloudState();
    declareEsvIds(first.state, ['esv-a']);
    await expect(check('&{esv.a}', first.state)).resolves.toBeUndefined();
    const error = await refusal(check('&{esv.a}', second.state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('49: two imports that overlap keep an id until both are done, and a release is made once', async () => {
    const { state } = cloudState();
    const first = declareEsvIds(state, ['esv-a']);
    const second = declareEsvIds(state, ['esv-a']);
    first();
    first();
    await expect(check('&{esv.a}', state)).resolves.toBeUndefined();
    second();
    await refusal(check('&{esv.a}', state));
  });

  test('50: an id is declared in the one spelling that the documented mapping gives, as an id that exists is found', async () => {
    const { state } = cloudState();
    declareEsvIds(state, ['esv-My_Name']);
    await expect(check('&{esv.My_Name}', state)).resolves.toBeUndefined();
    for (const text of ['&{esv.my.name}', '&{esv.My.Name}', '&{esv.My-Name}']) {
      const error = await refusal(check(text, state));
      expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    }
  });

  test('50a: a declared id does not satisfy a name that types a hyphen', async () => {
    const { state } = cloudState();
    declareEsvIds(state, ['esv-a-b']);
    await expect(check('&{esv.a.b}', state)).resolves.toBeUndefined();
    const error = await refusal(check('&{esv.a-b}', state));
    expect(error.message).toContain("'-' in the name");
  });

  test('51: declaring ids reads nothing and prints nothing', () => {
    const { state, output } = cloudState();
    declareEsvIds(state, []);
    declareEsvIds(state, ['esv-a'])();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
    expect(output).toEqual({ printed: [], debugged: [], verbose: [] });
  });
});
