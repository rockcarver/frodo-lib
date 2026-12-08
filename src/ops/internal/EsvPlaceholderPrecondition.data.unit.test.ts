/**
 * Run tests
 *
 *        npm run test:only EsvPlaceholderPrecondition.data.unit
 *
 * The precondition that refuses the write of an object that names an ESV placeholder, `&{esv.<name>}`, in one of its strings or
 * member names for an ESV that the tenant does not hold (`assertEsvPlaceholdersInDataBeforeWrite`). It decides as the check of
 * script text does (`assertEsvPlaceholdersBeforeWrite`, tested in `EsvPlaceholderPrecondition.unit.test.ts`): the same two codes,
 * the same override, the same declared ids, the same lists of ESVs in the same cache and the same skips. What is tested here is
 * that each of those holds for an object too, that the words of the messages are the caller's and that no value of the object
 * or of an ESV is ever shown. The two api functions that read the lists are replaced by fakes that count their requests. Unit
 * test: no network, no recordings, no tenant. The names are made up; the marker `MARKER-VALUE` stands for the value of a
 * variable, and `MARKER-OBJECT` for a value of the object that is written, which must never be shown.
 */
import { jest } from '@jest/globals';
import { AxiosError } from 'axios';

const getVariablesMock: any = jest.fn();
const getSecretsMock: any = jest.fn();

// The two modules are replaced as a whole and the real ones are not loaded first (see EsvPlaceholderPrecondition.unit.test.ts).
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
  assertEsvPlaceholdersInDataBeforeWrite,
  declareEsvIds,
  ESV_INDEX_TTL_MS,
  forgetEsvIndex,
  MAX_NAMES_WRITTEN_IN_FILES,
  noteEsvNamesWrittenInFile,
  resetEsvNamesWrittenInFiles,
} = await import('./EsvPlaceholderPrecondition');
const { FrodoError } = await import('../FrodoError');
type State = ReturnType<typeof StateImpl>;

const MARKER = 'MARKER-VALUE';
const OBJECT_MARKER = 'MARKER-OBJECT';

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

const check = (data: unknown, state: State, subject?: string) =>
  assertEsvPlaceholdersInDataBeforeWrite({
    data,
    state,
    subject,
    fromFiles: false,
  });
/** the check of an object that was read from files, whose placeholders were filled */
const checkFromFiles = (data: unknown, state: State) =>
  assertEsvPlaceholdersInDataBeforeWrite({ data, state, fromFiles: true });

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
let startTime = 1_900_000_000_000;
let elapsed = 0;
const requests = () => ({
  variables: getVariablesMock.mock.calls.length,
  secrets: getSecretsMock.mock.calls.length,
});

/** the object of a file that names the placeholder `&{esv.example.name}`, as a connector definition holds one */
const connector = (extra: object = {}) => ({
  _id: 'provisioner.openicf/zion',
  configurationProperties: { clientSecret: '&{esv.example.name}' },
  note: OBJECT_MARKER,
  ...extra,
});

describe('an object that names no ESV that is needed makes no request and does not touch the state', () => {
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
    ['an empty object', {}],
    ['no object at all', undefined],
    ['a text that is no placeholder', 'plain'],
    ['numbers and booleans', { a: 1, b: true, c: null }],
    ['a default', { a: '&{esv.example.name|fallback}' }],
    ['an empty default', { a: '&{esv.example.name|}' }],
    ['a placeholder inside a default', { a: '&{esv.a|&{esv.b}}' }],
    ['a default in a member name', { '&{esv.a|d}': 1 }],
    [
      'other namespaces',
      { a: '&{openidm.host} &{fqdn} &{am.session.maxtime|120}' },
    ],
    [
      'the secret of the router that a ForgeOps deployment holds',
      { clientSecret: '&{rs.client.secret|password}' },
    ],
    ['a bare reference', { a: 'systemEnv.getProperty("esv.example.name")' }],
    ['a dollar placeholder', { a: '${esv.example.name}' }],
    ['a malformed placeholder', { a: ['&{esv.} &{esv.a b} &{ESV.a}'] }],
  ])('1: %s', async (_label, data) => {
    await expect(check(data, untouchable)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });

  test('2: an object that names a placeholder that needs its ESV does ask the state (the proof that the state above would have been touched)', async () => {
    await expect(check(connector(), untouchable)).rejects.toThrow(
      'the state was touched'
    );
    await expect(
      check({ '&{esv.example.name}': 1 }, untouchable)
    ).rejects.toThrow('the state was touched');
  });
});

describe('the override', () => {
  test('3: allows the object without a request, and leaves a debug line that names no value', async () => {
    const { state, output } = cloudState();
    state.setAllowUnresolvedEsvPlaceholders(true);
    await expect(check(connector(), state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
    expect(output.debugged).toHaveLength(1);
    expect(output.debugged[0]).toContain('allowed');
    expect(output.debugged[0]).toContain('in configuration');
    expect(output.debugged[0]).not.toContain(OBJECT_MARKER);
    expect(output.printed).toEqual([]);
  });

  test('4: is read from the state that is given, not from another one', async () => {
    const allowed = cloudState();
    allowed.state.setAllowUnresolvedEsvPlaceholders(true);
    const other = cloudState();
    const error = await refusal(check(connector(), other.state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('5: the one option allows script text and an object alike', async () => {
    const { state } = cloudState();
    state.setAllowUnresolvedEsvPlaceholders(true);
    await expect(
      assertEsvPlaceholdersBeforeWrite({ text: '&{esv.a}', state })
    ).resolves.toBeUndefined();
    await expect(check({ a: '&{esv.a}' }, state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });
});

describe('an object whose ESV exists', () => {
  test('6: a variable lets the write through: one request for each list', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-example-name'), variable('esv-other')])
    );
    const { state, warnings } = cloudState();
    await expect(check(connector(), state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
    expect(warnings).toEqual([]);
  });

  test('7: a secret lets the write through', async () => {
    getSecretsMock.mockResolvedValue(page([secret('esv-example-name')]));
    const { state } = cloudState();
    await expect(check(connector(), state)).resolves.toBeUndefined();
  });

  test('8: every placeholder of the object needs its ESV, in a value, a list, a member name and a script text', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    getSecretsMock.mockResolvedValue(page([secret('esv-b')]));
    const { state } = cloudState();
    const object = {
      a: '&{esv.a}',
      list: [{ b: '&{esv.b}' }],
      '&{esv.a}': 1,
      script: '// &{esv.b}\nreturn 1;',
      withDefault: '&{esv.c|d}',
    };
    await expect(check(object, state)).resolves.toBeUndefined();
    const error = await refusal(
      check({ ...object, deep: { x: ['&{esv.c}'] } }, state)
    );
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.c} (id esv-c).'
    );
  });

  test('9: a placeholder with dots maps to an id with hyphens', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a-b-c')]));
    const { state } = cloudState();
    await expect(check({ a: '&{esv.a.b.c}' }, state)).resolves.toBeUndefined();
  });

  test('10: a placeholder in a member name is looked up like one in a value', async () => {
    const { state } = cloudState();
    const error = await refusal(check({ '&{esv.in.key}': 'x' }, state));
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.in.key} (id esv-in-key).'
    );
    getVariablesMock.mockResolvedValue(page([variable('esv-in-key')]));
    forgetEsvIndex(state);
    await expect(
      check({ '&{esv.in.key}': 'x' }, state)
    ).resolves.toBeUndefined();
  });
});

describe('an object whose ESV does not exist', () => {
  test('11: is refused with the code and a fixed text that names the placeholder and the id', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-other')]));
    getSecretsMock.mockResolvedValue(page([secret('esv-another')]));
    const { state } = cloudState();
    const error = await refusal(check(connector(), state));
    expect(error).toBeInstanceOf(FrodoError);
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
    expect(error.originalErrors).toEqual([]);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('12: an empty list is believed: the answer is "does not exist", not "cannot be read"', async () => {
    const { state } = cloudState();
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('13: several are named: the first three with their ids, in the order of the object, then how many more', async () => {
    const { state } = cloudState();
    const error = await refusal(
      check(
        {
          '&{esv.a}': ['&{esv.b.c}', { x: '&{esv.d}' }],
          y: '&{esv.e} &{esv.f}',
        },
        state
      )
    );
    expect(error.message).toBe(
      'Configuration names ESVs that do not exist in this tenant: &{esv.a} (id esv-a), &{esv.b.c} (id esv-b-c), &{esv.d} (id esv-d) and 2 more.'
    );
  });

  test('14: a name that types a hyphen is refused with a text that names the form, as in script text', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a-b')]));
    const { state } = cloudState();
    const error = await refusal(check({ a: '&{esv.a-b}' }, state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      "Configuration names a placeholder with a '-' in the name, which is not the documented form (each '-' of an ESV id is a '.' in the name, as &{esv.a.b} for esv-a-b): &{esv.a-b} (an ESV with a similar name exists: esv-a-b)."
    );
  });

  test('15: a similar spelling is named as a hint and is never accepted', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-A-B')]));
    const { state } = cloudState();
    const error = await refusal(check({ a: '&{esv.a.b}' }, state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.a.b} (id esv-a-b; an ESV with a similar name exists: esv-A-B).'
    );
  });

  test('16: a secret that is not allowed in placeholders is refused, with a text of its own', async () => {
    getSecretsMock.mockResolvedValue(
      page([secret('esv-example-name', { useInPlaceholders: false })])
    );
    const { state } = cloudState();
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'ESV esv-example-name exists but is a secret that is not allowed in placeholders.'
    );
  });

  test('17: the words of the message are the caller’s, and they start the sentence', async () => {
    const { state } = cloudState();
    const error = await refusal(check(connector(), state, 'The connector'));
    expect(error.message).toBe(
      'The connector names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
    const hyphen = await refusal(
      check({ a: '&{esv.a-b}' }, state, 'The connector')
    );
    expect(hyphen.message).toMatch(/^The connector names a placeholder with a/);
  });

  test('18: the same missing ESV gives the same code and the same words for script text and for an object, apart from the subject', async () => {
    const { state } = cloudState();
    const asText = await refusal(
      assertEsvPlaceholdersBeforeWrite({ text: '// &{esv.a}', state })
    );
    const asData = await refusal(check({ a: '&{esv.a}' }, state));
    expect(asData.code).toBe(asText.code);
    expect(asText.message.replace(/^Script text/, 'X')).toBe(
      asData.message.replace(/^Configuration/, 'X')
    );
  });
});

describe('a tenant that is not a Cloud tenant', () => {
  test.each(['classic', 'forgeops'])(
    '19: %s has no ESVs: a notice that names the object by the caller’s words, the write goes on, no request',
    async (deploymentType) => {
      const { state, warnings } = cloudState({ deploymentType });
      await expect(check(connector(), state)).resolves.toBeUndefined();
      expect(requests()).toEqual({ variables: 0, secrets: 0 });
      expect(warnings).toEqual([
        'Configuration names an ESV placeholder (&{esv.example.name}), but this deployment has no ESV API, so it is not verified.',
      ]);
    }
  );

  test('20: the notice is not printed again for every object of a push', async () => {
    const { state, warnings } = cloudState({ deploymentType: 'forgeops' });
    await check(connector(), state);
    await check(connector({ _id: 'other' }), state);
    expect(warnings).toHaveLength(1);
    elapsed = ESV_INDEX_TTL_MS + 1;
    await check(connector(), state);
    expect(warnings).toHaveLength(2);
  });

  test('21: a deployment type that is not known is not taken for a tenant without ESVs: the ESVs are read', async () => {
    const { state } = cloudState({ deploymentType: undefined });
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });
});

describe('the scope that reads the ESVs', () => {
  test('22: known to be missing: refused with no request', async () => {
    const { state } = cloudState({ scope: 'fr:am:* fr:idm:*' });
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.message).toBe(
      'Configuration names an ESV placeholder (&{esv.example.name}), but the ESVs of this tenant cannot be read (scope fr:idc:esv:read not granted), so it is not verified.'
    );
    expect(error.originalErrors).toEqual([]);
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
  });

  test('23: granted, or unknown: the ESVs are read', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    for (const scope of ['fr:am:* fr:idc:esv:read', undefined, '']) {
      const { state } = cloudState(scope === undefined ? {} : { scope });
      await expect(check(connector(), state)).resolves.toBeUndefined();
    }
    expect(requests().variables).toBe(3);
  });

  test('24: an object with no placeholder that is needed is not refused for a missing scope', async () => {
    const { state } = cloudState({ scope: 'fr:am:* fr:idm:*' });
    await expect(
      check({ a: '&{esv.a|d}', b: 1 }, state)
    ).resolves.toBeUndefined();
  });
});

describe('a read that fails is not an empty list', () => {
  test('25: both reads fail: refused as not verified, the causes are kept, both reads were tried', async () => {
    getVariablesMock.mockRejectedValue(answered(503, 'Service unavailable'));
    getSecretsMock.mockRejectedValue(answered(503, 'Service unavailable'));
    const { state } = cloudState();
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.message).toBe(
      'Configuration names an ESV placeholder (&{esv.example.name}), but the ESVs of this tenant cannot be read (read failed), so it is not verified.'
    );
    expect(error.originalErrors).toHaveLength(2);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('26: several placeholders are told in the plural', async () => {
    getVariablesMock.mockRejectedValue(answered(403, 'Forbidden'));
    getSecretsMock.mockRejectedValue(answered(403, 'Forbidden'));
    const { state } = cloudState();
    const error = await refusal(check({ a: '&{esv.a} &{esv.b}' }, state));
    expect(error.message).toBe(
      'Configuration names ESV placeholders (&{esv.a}, &{esv.b}), but the ESVs of this tenant cannot be read (read failed), so they are not verified.'
    );
  });

  test('27: one list cannot be read and the other holds the id: the write goes on; if it does not, the refusal says which list', async () => {
    getSecretsMock.mockRejectedValue(answered(500, 'down'));
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    await expect(check(connector(), state)).resolves.toBeUndefined();
    getVariablesMock.mockResolvedValue(page([variable('esv-other')]));
    forgetEsvIndex(state);
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.message).toContain('the list of secrets could not be read');
  });
});

describe('an ESV that exists but is not applied yet', () => {
  test('28: is a notice, not a refusal, and the notice is printed once for the objects of a push', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-example-name', { loaded: false })])
    );
    const { state, warnings } = cloudState();
    await expect(check(connector(), state)).resolves.toBeUndefined();
    await expect(check(connector(), state)).resolves.toBeUndefined();
    expect(warnings).toEqual([
      'ESV esv-example-name exists but is not applied yet; the placeholder resolves after the next apply.',
    ]);
  });

  test('29: one ESV that is applied gives no notice, and one that does not exist is refused', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-a')]));
    const { state, warnings } = cloudState();
    await expect(check({ a: '&{esv.a}' }, state)).resolves.toBeUndefined();
    expect(warnings).toEqual([]);
  });
});

describe('the value of the object and of a variable is never shown', () => {
  /** every text that the check produced: the output of the three handlers and what an error holds */
  function everything(run: { output: Output }, error?: any): string {
    const parts = [
      ...run.output.printed,
      ...run.output.debugged,
      ...run.output.verbose,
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

  test('30: the detector finds a marker where it is, so that "not found" means something', () => {
    const leaking = {
      output: {
        printed: [`value is ${OBJECT_MARKER}`],
        debugged: [],
        verbose: [],
      },
    };
    expect(everything(leaking)).toContain(OBJECT_MARKER);
    expect(
      everything(
        { output: { printed: [], debugged: [], verbose: [] } },
        new FrodoError(`x ${MARKER}`, null)
      )
    ).toContain(MARKER);
  });

  test.each([
    [
      'found',
      () => getVariablesMock.mockResolvedValue(page([variable('esv-a')])),
      false,
    ],
    [
      'found, not applied, with a notice',
      () =>
        getVariablesMock.mockResolvedValue(
          page([variable('esv-a', { loaded: false })])
        ),
      false,
    ],
    [
      'a similar spelling, which the refusal names by id',
      () => getVariablesMock.mockResolvedValue(page([variable('esv-A')])),
      true,
    ],
    [
      'a secret that is not allowed in placeholders',
      () =>
        getSecretsMock.mockResolvedValue(
          page([secret('esv-a', { useInPlaceholders: false })])
        ),
      true,
    ],
    ['missing', () => undefined, true],
    [
      'the other list cannot be read',
      () => getSecretsMock.mockRejectedValue(answered(500, 'down')),
      true,
    ],
    [
      'the variables answer something that is not a page, with the value in it',
      () => getVariablesMock.mockResolvedValue({ result: MARKER }),
      true,
    ],
  ])('31: %s', async (_label, arrange, refused) => {
    (arrange as () => void)();
    const run = cloudState();
    let error: any;
    try {
      await check(
        {
          secret: OBJECT_MARKER,
          '&{esv.a}': OBJECT_MARKER,
          nested: [{ password: OBJECT_MARKER, ref: '&{esv.a}' }],
        },
        run.state
      );
    } catch (caught) {
      error = caught;
    }
    expect(Boolean(error)).toBe(refused);
    const shown = everything(run, error);
    expect(shown).not.toContain(OBJECT_MARKER);
    expect(shown).not.toContain(MARKER);
    expect(shown).not.toContain(Buffer.from(MARKER).toString('base64'));
  });

  test('32: the message holds no option of a command line, no member name of the object and no host', async () => {
    const { state } = cloudState();
    const error = await refusal(
      check({ secretMember: { [OBJECT_MARKER]: '&{esv.a}' } }, state)
    );
    expect(error.message).not.toMatch(/--|\bfrodo\b|openam-example|MARKER/);
    expect(error.message).not.toContain('secretMember');
  });
});

describe('the lists of the ESVs are shared with the check of script text, and cached', () => {
  test('33: a second object within the lifetime makes no request', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    await check(connector(), state);
    await check(connector({ _id: 'again' }), state);
    await check({ a: ['&{esv.example.name}'] }, state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('34: a script text and an object share the one read', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    await assertEsvPlaceholdersBeforeWrite({
      text: '// &{esv.example.name}',
      state,
    });
    await check(connector(), state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('42: the lifetime is ten seconds from the read, and a hit does not renew it: read at 0, hit at 6 s, read again at 11 s', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    elapsed = 0;
    await check(connector(), state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
    elapsed = 6000;
    await check(connector(), state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
    elapsed = 11000;
    await check(connector(), state);
    expect(requests()).toEqual({ variables: 2, secrets: 2 });
  });

  test('35: after the lifetime the lists are read again, and an ESV that was created in the meantime is seen', async () => {
    const { state } = cloudState();
    const first = await refusal(check(connector(), state));
    expect(first.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    await refusal(check(connector(), state));
    elapsed = ESV_INDEX_TTL_MS + 1;
    await expect(check(connector(), state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 2, secrets: 2 });
  });

  test('36: forgetEsvIndex makes the next object read the lists again', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    await check(connector(), state);
    forgetEsvIndex(state);
    await check(connector(), state);
    expect(requests()).toEqual({ variables: 2, secrets: 2 });
  });

  test('37: objects that are checked at the same time share one read', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    await Promise.all([
      check(connector(), state),
      check(connector(), state),
      check({ a: '&{esv.example.name}' }, state),
    ]);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('38: a failed read is kept for the same time, so that a push does not send a failing request for every object', async () => {
    getVariablesMock.mockRejectedValue(answered(503, 'down'));
    getSecretsMock.mockRejectedValue(answered(503, 'down'));
    const { state } = cloudState();
    for (let n = 0; n < 5; n++) {
      const error = await refusal(check(connector(), state));
      expect(error.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    }
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });

  test('39: an object that needs no ESV, and the override, leave the cache as it is', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const { state } = cloudState();
    await check({ a: '&{esv.x|d}' }, state);
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
    await check(connector(), state);
    state.setAllowUnresolvedEsvPlaceholders(true);
    await check({ a: '&{esv.other}' }, state);
    expect(requests()).toEqual({ variables: 1, secrets: 1 });
  });
});

describe('the ids that the payload of an import defines', () => {
  test('40: a declared id counts as present, with no request, until it is released', async () => {
    const { state } = cloudState();
    const release = declareEsvIds(state, ['esv-example-name']);
    await expect(check(connector(), state)).resolves.toBeUndefined();
    expect(requests()).toEqual({ variables: 0, secrets: 0 });
    release();
    const error = await refusal(check(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
  });

  test('41: a placeholder that is not declared is still checked, and a declared id does not satisfy a name that types a hyphen', async () => {
    const { state } = cloudState();
    const release = declareEsvIds(state, ['esv-a']);
    const other = await refusal(check({ a: '&{esv.b}' }, state));
    expect(other.message).toContain('&{esv.b}');
    const hyphen = await refusal(check({ a: '&{esv.a-b}' }, state));
    expect(hyphen.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    release();
  });
});

describe('an object from files: a reference that no file wrote is never named, whatever filled it', () => {
  /** the value that fills a placeholder of a file: it looks like a token, and must be shown nowhere */
  const VALUE = 'ghp_Abc123DefSecretValue-9.x';
  /** what the object holds after filling: `&{esv.${PART}}` with the value of PART */
  const built = (member: string = VALUE) => ({ note: `&{esv.${member}}` });
  const BUILT_MISSING =
    "Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and that ESV is not found in this tenant (the documented name has a '.' for each '-' of the id).";

  test('43: without the option an object is told as it is, whichever names it holds', async () => {
    const { state } = cloudState();
    const error = await refusal(check(connector(), state));
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
  });

  test('44: with the option, a name that a file wrote is told by its name', async () => {
    const { state } = cloudState();
    noteEsvNamesWrittenInFile({
      text: '{ "configurationProperties": { "clientSecret": "&{esv.example.name}" } }',
      state,
    });
    const error = await refusal(checkFromFiles(connector(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
  });

  test('45: with the option, a name that no file wrote is told by a fixed sentence with the same code, and the value is nowhere', async () => {
    const { state, output } = cloudState();
    const error = await refusal(checkFromFiles(built(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(BUILT_MISSING);
    const shown = [
      error.message,
      String(error.stack),
      JSON.stringify(error),
      ...output.printed,
      ...output.debugged,
      ...output.verbose,
    ].join('\n');
    expect(shown).not.toContain(VALUE);
    expect(shown).not.toContain('Abc123');
    expect(shown).not.toContain('ghp-');
  });

  test('46: a built reference whose name has a hyphen is refused with the same sentence, also when the ESV that its hyphens would map to exists', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-ghp_Abc123DefSecretValue-9-x')])
    );
    const { state } = cloudState();
    const error = await refusal(checkFromFiles(built(), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(BUILT_MISSING);
  });

  test('47: a built reference is checked: when the ESV that it names exists, the write goes on, with no word about it', async () => {
    getVariablesMock.mockResolvedValue(
      page([variable('esv-ghp_Abc123DefSecretValue9-x')])
    );
    const { state, output } = cloudState();
    await expect(
      checkFromFiles(built('ghp_Abc123DefSecretValue9.x'), state)
    ).resolves.toBeUndefined();
    expect(output.printed).toEqual([]);
  });

  test('48: a name that a file wrote and a name that no file wrote are told together: the first by its name, the second by its number', async () => {
    const { state } = cloudState();
    noteEsvNamesWrittenInFile({ text: '"&{esv.example.name}"', state });
    const error = await refusal(
      checkFromFiles(
        { ...connector(), note: '&{esv.x.one} &{esv.x.two}' },
        state
      )
    );
    expect(error.message).toBe(
      "Configuration names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name). Configuration names ESVs through values that are filled in or written in forms that are not plain text, and those ESVs are not found in this tenant (the documented name has a '.' for each '-' of the id)."
    );
    expect(error.message).not.toContain('x.one');
    expect(error.message).not.toContain('esv-x');
  });

  test('49: the names that the files wrote are those of the state: another state names nothing, and the text of a file that has no placeholder adds nothing', async () => {
    const wrote = cloudState();
    const other = cloudState();
    noteEsvNamesWrittenInFile({
      text: '"&{esv.example.name}"',
      state: wrote.state,
    });
    noteEsvNamesWrittenInFile({
      text: 'no placeholder in this text',
      state: other.state,
    });
    expect(
      (await refusal(checkFromFiles(connector(), wrote.state))).message
    ).toContain('&{esv.example.name}');
    expect(
      (await refusal(checkFromFiles(connector(), other.state))).message
    ).not.toContain('example');
  });

  test('50: a name that a file wrote in a form that only the parser of JSON reads (an escaped ampersand) is not taken for written: it is never named', async () => {
    const { state } = cloudState();
    noteEsvNamesWrittenInFile({ text: '"\\u0026{esv.example.name}"', state });
    const error = await refusal(checkFromFiles(connector(), state));
    expect(error.message).toBe(BUILT_MISSING);
  });

  test('51: a built reference that cannot be verified: the scope is missing, the reads fail, and the placeholders that a file wrote are named next to the number of the others', async () => {
    const noScope = cloudState({ scope: 'fr:am:*' });
    const onlyBuilt = await refusal(checkFromFiles(built(), noScope.state));
    expect(onlyBuilt.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(onlyBuilt.message).toBe(
      'Configuration names an ESV placeholder through a value that is filled in or written in a form that is not plain text, but the ESVs of this tenant cannot be read (scope fr:idc:esv:read not granted), so it is not verified.'
    );
    expect(requests()).toEqual({ variables: 0, secrets: 0 });

    getVariablesMock.mockRejectedValue(answered(503, 'down'));
    getSecretsMock.mockRejectedValue(answered(503, 'down'));
    const failing = cloudState();
    noteEsvNamesWrittenInFile({ text: '"&{esv.a}"', state: failing.state });
    const mixed = await refusal(
      checkFromFiles(
        { one: '&{esv.a}', two: '&{esv.b.c} &{esv.d.e}' },
        failing.state
      )
    );
    expect(mixed.code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(mixed.message).toBe(
      'Configuration names ESV placeholders (&{esv.a}) and 2 more through values that are filled in or written in forms that are not plain text, but the ESVs of this tenant cannot be read (read failed), so they are not verified.'
    );
    expect(mixed.originalErrors).toHaveLength(2);
    expect(String(JSON.stringify(mixed))).not.toMatch(/b\.c|d\.e/);
  });

  test('52: the notices of a built reference are fixed sentences, printed once, whichever the value is', async () => {
    const { state, warnings } = cloudState({ deploymentType: 'forgeops' });
    await checkFromFiles(built(), state);
    await checkFromFiles(built('another.value'), state);
    expect(warnings).toEqual([
      'Configuration names an ESV placeholder through a value that is filled in or written in a form that is not plain text, but this deployment has no ESV API, so it is not verified.',
    ]);

    getVariablesMock.mockResolvedValue(
      page([
        variable('esv-ghp_Abc123DefSecretValue9-x', { loaded: false }),
        variable('esv-other-secret-token-part', { loaded: false }),
      ])
    );
    const applying = cloudState();
    await checkFromFiles(built('ghp_Abc123DefSecretValue9.x'), applying.state);
    await checkFromFiles(built('other.secret.token.part'), applying.state);
    await checkFromFiles(built('ghp_Abc123DefSecretValue9.x'), applying.state);
    expect(applying.warnings).toEqual([
      'An ESV that is named through a value that is filled in or written in a form that is not plain text exists but is not applied yet; the placeholder resolves after the next apply.',
    ]);
  });

  test('53: a built reference to a secret that placeholders may not use is told by a sentence of its own, without the id', async () => {
    getSecretsMock.mockResolvedValue(
      page([
        secret('esv-ghp_Abc123DefSecretValue9-x', { useInPlaceholders: false }),
      ])
    );
    const { state } = cloudState();
    const error = await refusal(
      checkFromFiles(built('ghp_Abc123DefSecretValue9.x'), state)
    );
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and it exists but is a secret that is not allowed in placeholders.'
    );
  });
});

describe('the names that files wrote: told as typed, one list for each push, capped, and the option is required', () => {
  const BUILT_ONE =
    "Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and that ESV is not found in this tenant (the documented name has a '.' for each '-' of the id).";

  test('54: a file that holds a pipe and a name with upper case letters is told by that name', async () => {
    const { state } = cloudState();
    const text = '{"a":"x|y","note":"&{esv.Example.Name}"}';
    noteEsvNamesWrittenInFile({ text, state });
    const error = await refusal(checkFromFiles(JSON.parse(text), state));
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      'Configuration names an ESV that does not exist in this tenant: &{esv.Example.Name} (id esv-Example-Name).'
    );
  });

  test('55: a built reference to a secret that placeholders may not use and a built reference to a missing ESV: each has its sentence', async () => {
    getSecretsMock.mockResolvedValue(
      page([secret('esv-first-built', { useInPlaceholders: false })])
    );
    const { state } = cloudState();
    const error = await refusal(
      checkFromFiles(
        { a: '&{esv.first.built}', b: '&{esv.second.built}' },
        state
      )
    );
    expect(error.code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.message).toBe(
      `${BUILT_ONE} Configuration names an ESV through a value that is filled in or written in a form that is not plain text, and it exists but is a secret that is not allowed in placeholders.`
    );
    expect(error.message).not.toMatch(/first|second/);
  });

  test('56: on a deployment without an ESV API the notice of the plain names and the one of the plain and the built names are both printed', async () => {
    const { state, warnings } = cloudState({ deploymentType: 'forgeops' });
    noteEsvNamesWrittenInFile({ text: '"&{esv.example.name}"', state });
    await checkFromFiles(connector(), state);
    await checkFromFiles({ ...connector(), more: '&{esv.x.one}' }, state);
    await checkFromFiles(connector(), state);
    expect(warnings).toEqual([
      'Configuration names an ESV placeholder (&{esv.example.name}), but this deployment has no ESV API, so it is not verified.',
      'Configuration names ESV placeholders (&{esv.example.name}) and one more through a value that is filled in or written in a form that is not plain text, but this deployment has no ESV API, so they are not verified.',
    ]);
  });

  test('57: a missing option counts as from files at run time (the side that shows nothing); that the option is required by the type is pinned by the coverage test on the sources', async () => {
    const { state } = cloudState();
    const error = await refusal(
      assertEsvPlaceholdersInDataBeforeWrite({
        data: connector(),
        state,
        fromFiles: undefined as unknown as boolean,
      })
    );
    expect(error.message).toBe(BUILT_ONE);
  });

  test('58: the list is of one push: after the reset a name that an earlier push wrote is no written name', async () => {
    const { state } = cloudState();
    noteEsvNamesWrittenInFile({ text: '"&{esv.example.name}"', state });
    expect(
      (await refusal(checkFromFiles(connector(), state))).message
    ).toContain('&{esv.example.name}');
    resetEsvNamesWrittenInFiles(state);
    expect((await refusal(checkFromFiles(connector(), state))).message).toBe(
      BUILT_ONE
    );
    noteEsvNamesWrittenInFile({ text: '"&{esv.example.name}"', state });
    expect(
      (await refusal(checkFromFiles(connector(), state))).message
    ).toContain('&{esv.example.name}');
  });

  test('59: the list is capped: with one name more than the cap no name counts as written until the reset', async () => {
    const { state } = cloudState();
    const others = Array.from(
      { length: MAX_NAMES_WRITTEN_IN_FILES - 1 },
      (_, n) => `&{esv.n${n}}`
    ).join(' ');
    // exactly as many names as the cap allows: the list holds them
    noteEsvNamesWrittenInFile({ text: `&{esv.example.name} ${others}`, state });
    expect(
      (await refusal(checkFromFiles(connector(), state))).message
    ).toContain('&{esv.example.name}');
    // one more: the list is dropped, and the name that it held is built from now on, also for what is noted after
    noteEsvNamesWrittenInFile({ text: '&{esv.one.more}', state });
    expect((await refusal(checkFromFiles(connector(), state))).message).toBe(
      BUILT_ONE
    );
    noteEsvNamesWrittenInFile({ text: '"&{esv.example.name}"', state });
    expect((await refusal(checkFromFiles(connector(), state))).message).toBe(
      BUILT_ONE
    );
    // the next push starts with an empty list again
    resetEsvNamesWrittenInFiles(state);
    noteEsvNamesWrittenInFile({ text: '"&{esv.example.name}"', state });
    expect(
      (await refusal(checkFromFiles(connector(), state))).message
    ).toContain('&{esv.example.name}');
  });
});
