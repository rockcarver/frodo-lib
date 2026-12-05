/**
 * Run tests
 *
 *        npm run test:only ScriptOps.esvPlaceholders
 *
 * The text of an AM script is checked for ESV placeholders (`&{esv.<name>}`, no default) before it is written: a script that
 * names an ESV that the tenant does not hold is not written, because AM may not start with it. The api functions of the
 * scripts and of the ESVs are fakes that count their requests: a refused write is zero PUTs, an allowed one is one. The real
 * precondition and the real scanner run. Unit test: no network, no recordings, no tenant. The names are made up.
 */
import { jest } from '@jest/globals';
import type { ScriptSkeleton } from '../api/ScriptApi';

const getScriptApiMock: any = jest.fn();
const putScriptMock: any = jest.fn();
const getVariablesMock: any = jest.fn();
const getSecretsMock: any = jest.fn();

// the api modules are replaced before anything else is loaded, so that the precondition and the scripts module, which are
// linked once, call the fakes
jest.unstable_mockModule('../api/ScriptApi', () => ({
  deleteScript: jest.fn(),
  deleteScriptByName: jest.fn(),
  getLibraryScriptConfigByName: jest.fn(),
  getScript: getScriptApiMock,
  getScriptByName: jest.fn(),
  getScripts: jest.fn(),
  putScript: putScriptMock,
}));
// the other functions of the two ESV modules are only named, because the modules that import them are linked too
jest.unstable_mockModule('../api/cloud/VariablesApi', () => ({
  getVariables: getVariablesMock,
  getVariable: jest.fn(),
  putVariable: jest.fn(),
  setVariableDescription: jest.fn(),
  deleteVariable: jest.fn(),
}));
jest.unstable_mockModule('../api/cloud/SecretsApi', () => ({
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

const { default: StateImpl } = await import('../shared/State');
const ScriptOps = await import('./ScriptOps');

const page = (items: object[]) => ({
  result: items,
  resultCount: items.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});
const variable = (id: string) => ({
  _id: id,
  valueBase64: Buffer.from('MARKER-VALUE').toString('base64'),
  loaded: true,
});

function newState(deploymentType = 'cloud') {
  const state = StateImpl({
    host: 'https://openam-example.forgeblocks.com/am',
    deploymentType,
    realm: 'alpha',
  });
  state.setForceUpdate(true);
  return state;
}

const encode = (text: string) => Buffer.from(text).toString('base64');
const PLACEHOLDER_TEXT = '// uses &{esv.example.name}\nvar x = 1;';

const script = (text: string | string[], extra: object = {}): ScriptSkeleton =>
  ({
    _id: 'script-1',
    name: 'Script One',
    description: 'd',
    default: false,
    script: text,
    language: 'JAVASCRIPT',
    context: 'AUTHENTICATION_TREE_DECISION_NODE',
    ...extra,
  }) as unknown as ScriptSkeleton;

const puts = () => putScriptMock.mock.calls.length;
const esvReads = () =>
  getVariablesMock.mock.calls.length + getSecretsMock.mock.calls.length;

/** the text that a put carried, decoded */
const puttedText = (call = 0) =>
  Buffer.from(
    (putScriptMock.mock.calls[call][0] as any).scriptData.script,
    'base64'
  ).toString();

async function refusal(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the write was not refused');
}

let clock = 1_900_000_000_000;

beforeEach(() => {
  jest.restoreAllMocks();
  clock += 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  getScriptApiMock.mockReset();
  putScriptMock.mockReset();
  getVariablesMock.mockReset();
  getSecretsMock.mockReset();
  putScriptMock.mockImplementation(
    async ({ scriptData }: { scriptData: any }) => scriptData
  );
  getVariablesMock.mockImplementation(async () => page([]));
  getSecretsMock.mockImplementation(async () => page([]));
});

describe('updateScript', () => {
  test('1: a script that names an ESV that does not exist is not written: zero PUTs, the code is in the error that this one wraps', async () => {
    const state = newState();
    const error = await refusal(
      ScriptOps.updateScript({
        scriptId: 'script-1',
        scriptData: script(PLACEHOLDER_TEXT),
        state,
      })
    );
    expect(puts()).toBe(0);
    expect(error.message).toBe('Error updating alpha realm script');
    expect(error.originalErrors[0].code).toBe('ESV_PLACEHOLDER_UNRESOLVED');
    expect(error.originalErrors[0].message).toBe(
      'Script text names an ESV that does not exist in this tenant: &{esv.example.name} (id esv-example-name).'
    );
  });

  test('2: the same script is written when the ESV exists: one PUT, and the text is sent as it was', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const state = newState();
    await ScriptOps.updateScript({
      scriptId: 'script-1',
      scriptData: script(PLACEHOLDER_TEXT),
      state,
    });
    expect(puts()).toBe(1);
    expect(puttedText()).toBe(PLACEHOLDER_TEXT);
  });

  test.each([
    ['lines of an array', () => PLACEHOLDER_TEXT.split('\n')],
    ['plain text', () => PLACEHOLDER_TEXT],
    ['base64 text', () => encode(PLACEHOLDER_TEXT)],
    [
      'plain text with CRLF lines',
      () => PLACEHOLDER_TEXT.replace(/\n/g, '\r\n'),
    ],
  ])(
    '3: %s is checked: refused with no ESV, written with it',
    async (_label, make) => {
      const state = newState();
      await refusal(
        ScriptOps.updateScript({
          scriptId: 'script-1',
          scriptData: script(make()),
          state,
        })
      );
      expect(puts()).toBe(0);
      getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
      clock += 100_000;
      await ScriptOps.updateScript({
        scriptId: 'script-1',
        scriptData: script(make()),
        state,
      });
      expect(puts()).toBe(1);
    }
  );

  test('4: a text with no placeholder, a default, another namespace or a bare reference is written with no ESV request', async () => {
    const state = newState();
    for (const text of [
      'var x = 1;',
      'var x = "&{esv.example.name|fallback}";',
      '&{openidm.host}',
      'systemEnv.getProperty("esv.example.name");',
    ]) {
      await ScriptOps.updateScript({
        scriptId: 'script-1',
        scriptData: script(text),
        state,
      });
    }
    expect(puts()).toBe(4);
    expect(esvReads()).toBe(0);
  });

  test('5: the override writes the text with no ESV request', async () => {
    const state = newState();
    state.setAllowUnresolvedEsvPlaceholders(true);
    await ScriptOps.updateScript({
      scriptId: 'script-1',
      scriptData: script(PLACEHOLDER_TEXT),
      state,
    });
    expect(puts()).toBe(1);
    expect(esvReads()).toBe(0);
  });

  test('6: a script that is identical to the remote is not written, and no ESV is read for it', async () => {
    const state = newState();
    state.setForceUpdate(false);
    getScriptApiMock.mockResolvedValue(
      script(encode(PLACEHOLDER_TEXT), { createdBy: 'x' })
    );
    const result = await ScriptOps.updateScript({
      scriptId: 'script-1',
      scriptData: script(PLACEHOLDER_TEXT),
      state,
    });
    expect(result).toBeNull();
    expect(puts()).toBe(0);
    expect(esvReads()).toBe(0);
  });

  test('7: a script that differs from the remote is checked before the write', async () => {
    const state = newState();
    state.setForceUpdate(false);
    getScriptApiMock.mockResolvedValue(script(encode('var x = 0;')));
    await refusal(
      ScriptOps.updateScript({
        scriptId: 'script-1',
        scriptData: script(PLACEHOLDER_TEXT),
        state,
      })
    );
    expect(puts()).toBe(0);
    expect(esvReads()).toBe(2);
  });

  test('8: a name that is taken is renamed and written again: the ESVs are read once for the two attempts, and a refused text writes nothing', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    const conflict: any = new Error('conflict');
    conflict.response = { status: 409 };
    putScriptMock.mockRejectedValueOnce(conflict);
    const state = newState();
    const written = await ScriptOps.updateScript({
      scriptId: 'script-1',
      scriptData: script(PLACEHOLDER_TEXT),
      state,
    });
    expect(puts()).toBe(2);
    expect(esvReads()).toBe(2);
    expect(written?.name).not.toBe('Script One');

    putScriptMock.mockReset();
    getVariablesMock.mockResolvedValue(page([]));
    clock += 100_000;
    await refusal(
      ScriptOps.updateScript({
        scriptId: 'script-2',
        scriptData: script(PLACEHOLDER_TEXT),
        state,
      })
    );
    expect(puts()).toBe(0);
  });

  test('9: the ESVs cannot be read: the write is refused as not verified, with the cause', async () => {
    getVariablesMock.mockRejectedValue(new Error('down'));
    getSecretsMock.mockRejectedValue(new Error('down'));
    const state = newState();
    const error = await refusal(
      ScriptOps.updateScript({
        scriptId: 'script-1',
        scriptData: script(PLACEHOLDER_TEXT),
        state,
      })
    );
    expect(puts()).toBe(0);
    expect(error.originalErrors[0].code).toBe('ESV_PLACEHOLDER_UNVERIFIED');
    expect(error.originalErrors[0].originalErrors).toHaveLength(2);
  });

  test('10: a tenant that is not a Cloud tenant gets a notice, and the script is written', async () => {
    const printed: string[] = [];
    const state = newState('classic');
    state.setPrintHandler((message, type) => {
      if (type === 'warn') printed.push(String(message));
    });
    await ScriptOps.updateScript({
      scriptId: 'script-1',
      scriptData: script(PLACEHOLDER_TEXT),
      state,
    });
    state.setPrintHandler(undefined as any);
    expect(puts()).toBe(1);
    expect(esvReads()).toBe(0);
    expect(printed).toHaveLength(1);
  });
});

describe('the other ways to write the text of a script reach updateScript', () => {
  test('11: updateScriptSource: a source that names a missing ESV is not written', async () => {
    getScriptApiMock.mockResolvedValue(script(encode('var x = 0;')));
    const state = newState();
    await refusal(
      ScriptOps.updateScriptSource({
        scriptId: 'script-1',
        source: PLACEHOLDER_TEXT,
        state,
      })
    );
    expect(puts()).toBe(0);
    getVariablesMock.mockResolvedValue(page([variable('esv-example-name')]));
    clock += 100_000;
    await ScriptOps.updateScriptSource({
      scriptId: 'script-1',
      source: PLACEHOLDER_TEXT,
      state,
    });
    expect(puts()).toBe(1);
  });

  test('12: createScript: a script that is new and names a missing ESV is not written', async () => {
    const notFound: any = new Error('not found');
    notFound.response = { status: 404 };
    getScriptApiMock.mockRejectedValue(notFound);
    const state = newState();
    const error = await refusal(
      ScriptOps.createScript({
        scriptId: 'script-9',
        scriptName: 'New',
        scriptData: script(PLACEHOLDER_TEXT),
        state,
      })
    );
    expect(error.message).toContain('Error creating alpha realm script');
    expect(puts()).toBe(0);
  });

  test('13: importScripts: the refused script goes to the callback as a failure and the others are written', async () => {
    getVariablesMock.mockResolvedValue(page([variable('esv-exists')]));
    const results: { error?: any; value?: any }[] = [];
    const state = newState();
    await ScriptOps.importScripts({
      importData: {
        meta: {},
        script: {
          a: script('// &{esv.exists}', { _id: 'a', name: 'A' }),
          b: script('// &{esv.missing}', { _id: 'b', name: 'B' }),
          c: script('var c = 1;', { _id: 'c', name: 'C' }),
        },
      } as any,
      options: { deps: true, reUuid: false, includeDefault: false },
      resultCallback: (error, value) => results.push({ error, value }),
      state,
    });
    expect(puts()).toBe(2);
    expect(results.filter((r) => r.error)).toHaveLength(1);
    expect(results.find((r) => r.error)?.error.originalErrors[0].code).toBe(
      'ESV_PLACEHOLDER_UNRESOLVED'
    );
    // one read for the whole import, not one for each script
    expect(esvReads()).toBe(2);
  });

  test('14: importScripts without a callback throws for the refused script', async () => {
    const state = newState();
    const error = await refusal(
      ScriptOps.importScripts({
        importData: {
          meta: {},
          script: { b: script('// &{esv.missing}', { _id: 'b', name: 'B' }) },
        } as any,
        options: { deps: true, reUuid: false, includeDefault: false },
        state,
      })
    );
    expect(error.message).toContain("Error importing alpha realm script 'B'");
    expect(puts()).toBe(0);
  });
});
