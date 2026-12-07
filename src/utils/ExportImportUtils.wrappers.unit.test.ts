/**
 * Run tests
 *
 *        npm run test:only -- src/utils/ExportImportUtils.wrappers
 *
 * The functions of `ExportImportUtils.ts` that read or write a file, or take the values of a state, are wrappers
 * around the pure functions of `ExportFileFormatUtils.ts`. These tests prove that the wrappers still write and read
 * the bytes that they wrote and read before the split: `src/test/exportFileFormat/frozenOutputs.json` holds the text
 * that the unchanged functions produced at commit 6a1d26043 for the inputs of
 * `src/test/exportFileFormat/differentialCases.ts` (a fixed clock, a fixed state), and every case is compared byte for
 * byte. They also prove the one change: `saveJsonToFile` and `saveToFile` no longer change the object they are given.
 *
 * Hermetic: no network; files go to a temporary directory that is removed afterwards.
 */
import fs from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { jest } from '@jest/globals';
import { FrodoError } from '../ops/FrodoError';
import {
  combinationId,
  differentialCases,
  expectedRead,
  expectedReplacement,
  FILE_PATH_NAMES,
  FIXED_METADATA,
  FIXED_NOW,
  loadFrozenOutputs,
  makeFixedState,
  OPTION_COMBINATIONS,
  PLACEHOLDER_CONTENTS,
  PLACEHOLDER_STATE_VALUES,
  PROCESS_ENV_VALUES,
  SAVE_TO_FILE_CASES,
  SAVE_TO_FILE_OPTIONS,
  TYPED_FILENAME_CASES,
  WORKING_DIRECTORIES,
} from '../test/exportFileFormat/differentialCases';
import {
  chainOf,
  everythingOf,
  FILL_NAMES,
  FILL_SECRET,
  FILL_SECRET_START,
  holdFillValues,
  textsThatFailAfterTheFill,
} from '../test/utils/FileSetTestKit';
import * as format from './ExportFileFormatUtils';
import {
  escapePlaceholders,
  getFilePath,
  getMetadata,
  getTypedFilename,
  readJsonFile,
  replaceEnvSpecificValues,
  saveJsonToFile,
  saveTextToFile,
  saveToFile,
  unescapePlaceholders,
} from './ExportImportUtils';

const frozen = loadFrozenOutputs();

let dir: string;
let counter = 0;

/**
 * A new file name in the temporary directory.
 * @returns {string} the path
 */
function nextFile(): string {
  counter += 1;
  return join(dir, `out-${counter}.json`);
}

beforeAll(() => {
  dir = fs.mkdtempSync(join(tmpdir(), 'frodo-lib-wrappers-'));
  jest.useFakeTimers({
    now: new Date(FIXED_NOW),
    doNotFake: [
      'nextTick',
      'setImmediate',
      'setTimeout',
      'setInterval',
      'queueMicrotask',
    ],
  });
});

afterAll(() => {
  jest.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the fixed state', () => {
  test('gives the metadata header that the frozen outputs hold', () => {
    expect(getMetadata({ state: makeFixedState() })).toEqual(FIXED_METADATA);
  });
});

describe('saveJsonToFile writes the bytes it wrote before the split', () => {
  const cases = differentialCases();

  test('the differential corpus has at least 200 cases and every case is in the frozen outputs', () => {
    expect(cases.length).toBeGreaterThanOrEqual(200);
    expect(Object.keys(frozen.saveJsonToFile.cases).sort()).toEqual(
      cases.map((c) => c.id).sort()
    );
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  test('every case, with every combination of includeMeta, keepRev and keepModifiedProperties, is byte-identical to the frozen text', () => {
    const state = makeFixedState();
    const mismatches: string[] = [];
    let compared = 0;
    for (const { id, data } of differentialCases()) {
      for (const options of OPTION_COMBINATIONS) {
        const file = nextFile();
        // a fresh copy for every combination: this test compares bytes, whatever the function does to its input
        saveJsonToFile({
          data: JSON.parse(JSON.stringify(data)),
          filename: file,
          ...options,
          state,
        });
        const expected =
          frozen.saveJsonToFile.texts[
            frozen.saveJsonToFile.cases[id][combinationId(options)]
          ];
        compared += 1;
        if (fs.readFileSync(file, 'utf8') !== expected) {
          mismatches.push(`${id} [${combinationId(options)}]`);
        }
      }
    }
    expect(mismatches).toEqual([]);
    expect(compared).toBe(cases.length * OPTION_COMBINATIONS.length);
  });

  test('the object that is saved is not changed: no meta added, no _rev or modified key removed', () => {
    const state = makeFixedState();
    const changed: string[] = [];
    for (const { id, data } of differentialCases()) {
      const before = differentialCases().find((c) => c.id === id)?.data;
      for (const options of OPTION_COMBINATIONS) {
        saveJsonToFile({ data, filename: nextFile(), ...options, state });
        if (JSON.stringify(data) !== JSON.stringify(before)) {
          changed.push(`${id} [${combinationId(options)}]`);
        }
      }
    }
    expect({ count: changed.length, first: changed.slice(0, 5) }).toEqual({
      count: 0,
      first: [],
    });
  });

  test('saving an object twice gives the same bytes twice and leaves the object as it was', () => {
    const state = makeFixedState();
    const data = { _rev: '1', name: 'a', modified: 1 };
    const first = nextFile();
    const second = nextFile();
    saveJsonToFile({ data, filename: first, state });
    saveJsonToFile({ data, filename: second, state });
    expect(fs.readFileSync(first, 'utf8')).toBe(
      fs.readFileSync(second, 'utf8')
    );
    expect(data).toEqual({ _rev: '1', name: 'a', modified: 1 });
  });

  test('an unwritable path throws a FrodoError that names the file and carries the original error', () => {
    const state = makeFixedState();
    const blocking = join(dir, 'blocking-file');
    fs.writeFileSync(blocking, 'not a directory');
    const filename = join(blocking, 'sub', 'out.json');
    const save = () => saveJsonToFile({ data: { a: 1 }, filename, state });
    expect(save).toThrow(FrodoError);
    expect(save).toThrow(
      expect.objectContaining({
        message: `Error saving ${filename}`,
        originalErrors: [expect.objectContaining({ syscall: 'mkdir' })],
      })
    );
  });

  test('data with a circular reference throws a RangeError, not a FrodoError, writes nothing and is left as it was', () => {
    const state = makeFixedState();
    const circular: Record<string, unknown> = { a: 1, _rev: 'x' };
    circular.self = circular;
    const filename = nextFile();
    let thrown: unknown;
    try {
      saveJsonToFile({ data: circular, filename, state });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RangeError);
    expect(thrown).not.toBeInstanceOf(FrodoError);
    expect(fs.existsSync(filename)).toBe(false);
    expect(Object.keys(circular)).toEqual(['a', '_rev', 'self']);
    expect(circular._rev).toBe('x');
  });
});

describe('saveToFile writes the bytes it wrote before the split', () => {
  test('every case and switch is byte-identical to the frozen text', () => {
    const state = makeFixedState();
    const mismatches: string[] = [];
    let compared = 0;
    SAVE_TO_FILE_CASES.forEach(([type, identifier], index) => {
      for (const [
        includeMeta,
        keepModifiedProperties,
      ] of SAVE_TO_FILE_OPTIONS) {
        const data = JSON.parse(JSON.stringify(SAVE_TO_FILE_CASES[index][2]));
        const file = nextFile();
        saveToFile({
          type,
          data,
          identifier,
          filename: file,
          includeMeta,
          keepModifiedProperties,
          state,
        });
        const entry = frozen.saveToFile.find(
          (e) =>
            e.case === index &&
            e.includeMeta === includeMeta &&
            e.keepModifiedProperties === keepModifiedProperties
        );
        compared += 1;
        if (fs.readFileSync(file, 'utf8') !== entry?.text) {
          mismatches.push(
            `case ${index} [meta ${includeMeta}, modified ${keepModifiedProperties}]`
          );
        }
      }
    });
    expect(mismatches).toEqual([]);
    expect(compared).toBe(frozen.saveToFile.length);
  });

  test('the object that is saved is not changed, for an object and for an array', () => {
    const state = makeFixedState();
    const changed: number[] = [];
    SAVE_TO_FILE_CASES.forEach(([type, identifier, original], index) => {
      for (const [
        includeMeta,
        keepModifiedProperties,
      ] of SAVE_TO_FILE_OPTIONS) {
        const data = JSON.parse(JSON.stringify(original));
        saveToFile({
          type,
          data,
          identifier,
          filename: nextFile(),
          includeMeta,
          keepModifiedProperties,
          state,
        });
        if (JSON.stringify(data) !== JSON.stringify(original)) {
          changed.push(index);
        }
      }
    });
    expect({ count: changed.length, first: changed.slice(0, 5) }).toEqual({
      count: 0,
      first: [],
    });
  });

  test('an unwritable path throws a FrodoError that names the file', () => {
    const state = makeFixedState();
    const blocking = join(dir, 'blocking-file-2');
    fs.writeFileSync(blocking, 'not a directory');
    const filename = join(blocking, 'sub', 'out.json');
    expect(() =>
      saveToFile({
        type: 'script',
        data: { _id: 'a' },
        identifier: '_id',
        filename,
        state,
      })
    ).toThrow(expect.objectContaining({ message: `Error saving ${filename}` }));
  });
});

describe('saveTextToFile', () => {
  test('adds one newline to text that has none and none to text that has one', () => {
    const state = makeFixedState();
    const first = nextFile();
    const second = nextFile();
    saveTextToFile({ data: 'text', filename: first, state });
    saveTextToFile({ data: 'text\n', filename: second, state });
    expect(fs.readFileSync(first, 'utf8')).toBe('text\n');
    expect(fs.readFileSync(second, 'utf8')).toBe('text\n');
  });
});

describe('getTypedFilename', () => {
  test('is the function of the pure module (one definition)', () => {
    expect(getTypedFilename).toBe(format.getTypedFilename);
    expect(escapePlaceholders).toBe(format.escapePlaceholders);
    expect(unescapePlaceholders).toBe(format.unescapePlaceholders);
  });

  test('gives the frozen name for every case', () => {
    expect(frozen.getTypedFilename).toHaveLength(TYPED_FILENAME_CASES.length);
    const mismatches = frozen.getTypedFilename.filter((entry) => {
      const actual =
        entry.suffix === null
          ? getTypedFilename(entry.name, entry.type)
          : getTypedFilename(entry.name, entry.type, entry.suffix);
      return actual !== entry.result;
    });
    expect(mismatches).toEqual([]);
  });
});

describe('getFilePath', () => {
  test('gives the frozen path for every working directory and file name', () => {
    expect(frozen.getFilePath).toHaveLength(
      WORKING_DIRECTORIES.length * FILE_PATH_NAMES.length
    );
    const mismatches: string[] = [];
    for (const entry of frozen.getFilePath) {
      const state = makeFixedState();
      state.setDirectory(entry.directory);
      const actual = getFilePath({
        fileName: entry.fileName,
        mkdirs: false,
        state,
      });
      if (actual !== entry.result) {
        mismatches.push(`${entry.directory} + ${entry.fileName}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  test('creates the working directory and the folders of the file name when mkdirs is true, and only then', () => {
    const state = makeFixedState();
    const wd = join(dir, 'work', 'nested');
    state.setDirectory(wd);

    const noMkdirs = getFilePath({
      fileName: 'a/b/file.json',
      mkdirs: false,
      state,
    });
    expect(noMkdirs).toBe(`${wd}/a/b/file.json`);
    expect(fs.existsSync(wd)).toBe(false);

    const withMkdirs = getFilePath({
      fileName: 'a\\b\\file.json',
      mkdirs: true,
      state,
    });
    expect(withMkdirs).toBe(`${wd}/a/b/file.json`);
    expect(fs.existsSync(join(wd, 'a', 'b'))).toBe(true);
    expect(fs.existsSync(withMkdirs)).toBe(false);
  });

  test('creates the working directory for a file name without folders when mkdirs is true', () => {
    const state = makeFixedState();
    const wd = join(dir, 'plain-work');
    state.setDirectory(wd);

    expect(getFilePath({ fileName: 'file.json', mkdirs: false, state })).toBe(
      `${wd}/file.json`
    );
    expect(fs.existsSync(wd)).toBe(false);

    expect(getFilePath({ fileName: 'file.json', mkdirs: true, state })).toBe(
      `${wd}/file.json`
    );
    expect(fs.statSync(wd).isDirectory()).toBe(true);
  });

  test('creates the folders of the file name without a working directory', () => {
    // a relative path below the folder that the other tests of this module use for their files; removed afterwards
    const folder = join('test', 'fs_tmp', `wrappers-no-wd-${Date.now()}`);
    try {
      const state = makeFixedState();
      const result = getFilePath({
        fileName: `${folder}/sub/file.json`,
        mkdirs: true,
        state,
      });
      expect(result).toBe(`${folder.replaceAll('\\', '/')}/sub/file.json`);
      expect(fs.statSync(join(folder, 'sub')).isDirectory()).toBe(true);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('replaceEnvSpecificValues and readJsonFile', () => {
  afterEach(() => {
    for (const name of Object.keys(PROCESS_ENV_VALUES)) {
      delete process.env[name];
    }
  });

  test('every content gives the frozen result or the frozen error, with the process switch off and on', () => {
    for (const [name, value] of Object.entries(PROCESS_ENV_VALUES)) {
      process.env[name] = value;
    }
    expect(frozen.replaceEnvSpecificValues).toHaveLength(
      PLACEHOLDER_CONTENTS.length * 2
    );
    const mismatches: string[] = [];
    for (const entry of frozen.replaceEnvSpecificValues) {
      const state = makeFixedState();
      state.setEnvs(PLACEHOLDER_STATE_VALUES);
      state.setUseProcessEnvironmentForPlaceholders(entry.useProcess);
      let result: string | null = null;
      let error: string | null = null;
      try {
        result = replaceEnvSpecificValues({
          content: PLACEHOLDER_CONTENTS[entry.case],
          state,
        });
      } catch (e) {
        error = (e as Error).message;
      }
      const expected = expectedReplacement(entry);
      if (result !== expected.result || error !== expected.error) {
        mismatches.push(`case ${entry.case} (process ${entry.useProcess})`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  test('a placeholder without a value is a FrodoError with the message and no cause', () => {
    const state = makeFixedState();
    let thrown: unknown;
    try {
      replaceEnvSpecificValues({ content: '"${UNKNOWN}"', state });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FrodoError);
    expect((thrown as FrodoError).message).toBe(
      'No value found for placeholder "UNKNOWN"'
    );
    expect((thrown as FrodoError).originalErrors).toEqual([]);
  });

  test('readJsonFile gives the frozen result or the frozen error, with placeholders resolved and left alone', () => {
    const state = makeFixedState();
    state.setEnvs(PLACEHOLDER_STATE_VALUES);
    const mismatches: string[] = [];
    for (const entry of frozen.readJsonFile) {
      const file = nextFile();
      fs.writeFileSync(file, PLACEHOLDER_CONTENTS[entry.case]);
      let result: unknown = null;
      let error: string | null = null;
      try {
        result =
          readJsonFile({
            filePath: file,
            resolvePlaceholders: entry.resolvePlaceholders,
            state,
          }) ?? null;
      } catch (e) {
        error = (e as Error).message.replace(file, '<file>');
      }
      const expected = expectedRead(entry);
      if (
        JSON.stringify(result) !== JSON.stringify(expected.result) ||
        error !== expected.error
      ) {
        mismatches.push(
          `case ${entry.case} (resolve ${entry.resolvePlaceholders})`
        );
      }
    }
    expect(mismatches).toEqual([]);
  });

  test('a file that cannot be read is a FrodoError that names the file and carries the original error', () => {
    const state = makeFixedState();
    const missing = join(dir, 'missing.json');
    let thrown: unknown;
    try {
      readJsonFile({ filePath: missing, state });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FrodoError);
    expect((thrown as FrodoError).message).toBe(
      `Error reading file ${missing}`
    );
    expect((thrown as FrodoError).originalErrors).toEqual([
      expect.objectContaining({ code: 'ENOENT' }),
    ]);
  });

  test('a file that is not JSON is a FrodoError that names the file and says where, and keeps the error of the parser out of its causes', () => {
    const state = makeFixedState();
    const file = nextFile();
    fs.writeFileSync(file, '{not json');
    let thrown: unknown;
    try {
      readJsonFile({ filePath: file, state });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FrodoError);
    expect((thrown as FrodoError).message).toBe(
      `Error parsing JSON from ${file}`
    );
    // it held the SyntaxError of the parser, which quotes a window of the text that was parsed (the text after the placeholders
    // are filled): the cause says where the text fails and nothing of what it says
    expect((thrown as FrodoError).originalErrors).toHaveLength(1);
    expect((thrown as FrodoError).originalErrors[0]).not.toBeInstanceOf(
      SyntaxError
    );
    expect((thrown as FrodoError).originalErrors[0].message).toBe(
      'The text is not valid JSON at position 1, counted in the text after its placeholders are filled.'
    );
  });
});

describe('readJsonFile: a text that is not JSON once its placeholders are filled', () => {
  // V8 puts a window of the text that failed into the message of its parse error, the whole text when it is short, and the text
  // is the one after the fill: a value of the state or of the process would reach the message, the chain of causes and the stack
  const EXPLAINED = 'The text is not valid JSON';
  let restore: () => void = () => undefined;
  afterEach(() => restore());

  /**
   * Read a file and give what was thrown and everything that was printed meanwhile (the debug and the verbose output are on).
   * @param {string} text the text of the file
   * @param {'state' | 'environment'} mode where the values of the placeholders are
   * @param {boolean} resolvePlaceholders whether the placeholders are filled
   * @returns {{ error: unknown; printed: string }} what was thrown, and what was printed
   */
  function readAndWatch(
    text: string,
    mode: 'state' | 'environment',
    resolvePlaceholders = true
  ): { error: unknown; printed: string } {
    const state = makeFixedState();
    state.setDebug(true);
    state.setVerbose(true);
    restore = holdFillValues(state, mode);
    const file = nextFile();
    fs.writeFileSync(file, text);
    const printed: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (name) =>
        jest.spyOn(console, name).mockImplementation((...a: unknown[]) => {
          printed.push(a.map(String).join(' '));
        })
    );
    const out = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: unknown) => {
        printed.push(String(chunk));
        return true;
      });
    const err = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation((chunk: unknown) => {
        printed.push(String(chunk));
        return true;
      });
    let error: unknown;
    try {
      readJsonFile({ filePath: file, resolvePlaceholders, state });
    } catch (e) {
      error = e;
    } finally {
      [...spies, out, err].forEach((spy) => spy.mockRestore());
    }
    return { error, printed: printed.join('\n') };
  }

  describe.each(['state', 'environment'] as const)(
    'with the values in the %s',
    (mode) => {
      describe.each(textsThatFailAfterTheFill('"_id":"the-id",'))(
        'a file that is $name',
        ({ text }) => {
          it('names the file and shows no part of the value, in the error or in what is printed', () => {
            const { error, printed } = readAndWatch(text, mode);

            expect(error).toBeInstanceOf(FrodoError);
            expect((error as Error).message).toMatch(
              /^Error parsing JSON from .*out-\d+\.json$/
            );
            expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
            expect(printed).not.toContain(FILL_SECRET_START);
            expect(
              chainOf(error).filter((e) => e instanceof SyntaxError)
            ).toEqual([]);
            expect((chainOf(error)[1] as Error).message).toMatch(EXPLAINED);
          });
        }
      );
    }
  );

  it('says where the text fails in the text after the fill, and that is all it says', () => {
    // the member name is not followed by a colon: the parser says where, and that position is in the text after the fill
    const filled = `{"z" ${FILL_SECRET}}`;
    let position: string | undefined;
    try {
      JSON.parse(filled);
    } catch (e) {
      position = /position (\d+)/.exec((e as Error).message)?.[1];
    }
    expect(position).toBeDefined();

    const { error } = readAndWatch(`{"z" \${${FILL_NAMES.token}}}`, 'state');

    expect(chainOf(error).map((e) => (e as Error).message)).toEqual([
      expect.stringMatching(/^Error parsing JSON from /),
      `${EXPLAINED} at position ${position}, counted in the text after its placeholders are filled.`,
    ]);
  });

  it('keeps the window of the parser for a file that is read as it is written: the placeholders are not filled, so the window shows the placeholder and never the value', () => {
    // the state holds the secret under the name of the placeholder, and the file is not filled
    const placeholder = `\${${FILL_NAMES.token}}`;
    const { error, printed } = readAndWatch(
      `{"z": ${placeholder}}`,
      'state',
      false
    );

    expect(error).toBeInstanceOf(FrodoError);
    expect((error as Error).message).toMatch(
      /^Error parsing JSON from .*out-\d+\.json$/
    );
    const cause = chainOf(error)[1];
    expect(cause).toBeInstanceOf(SyntaxError);
    // a window of the file as it is written, which holds the placeholder and nothing that the placeholder stands for
    expect((cause as Error).message).toContain(`"z": \${`);
    expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
    expect(printed).not.toContain(FILL_SECRET_START);
  });

  it('shows the window for the unfilled file and not for the same file once it is filled', () => {
    const text = `{"z": \${${FILL_NAMES.token}}}`;

    const unfilled = readAndWatch(text, 'state', false);
    const filled = readAndWatch(text, 'state', true);

    expect((chainOf(unfilled.error)[1] as Error).message).toContain(`"z": \${`);
    expect(chainOf(unfilled.error)[1]).toBeInstanceOf(SyntaxError);
    expect(chainOf(filled.error)[1]).not.toBeInstanceOf(SyntaxError);
    expect((chainOf(filled.error)[1] as Error).message).toMatch(EXPLAINED);
    expect((chainOf(filled.error)[1] as Error).message).not.toContain('"z"');
    expect(everythingOf(filled.error)).not.toContain(FILL_SECRET_START);
  });

  describe.each([
    ['a word that is not a value', '{"a": abc}'],
    ['a character that cannot start a value', '{"a": }'],
    ['a text that ends where a value must start', '{"a": '],
    ['a list that ends where a value must start', '[1,'],
    ['an empty text', ''],
  ])('%s (the parser gives no position)', (_what, text) => {
    it('says only that the text is not JSON, with the file name in the error above it', () => {
      let message = '';
      try {
        JSON.parse(text);
      } catch (e) {
        message = (e as Error).message;
      }
      // the premise: V8 gives no position for this text (it differs between the versions of Node.js, so the case is skipped when it does)
      if (/at position \d+/.test(message)) return;

      const { error } = readAndWatch(text, 'state');

      expect(chainOf(error).map((e) => (e as Error).message)).toEqual([
        expect.stringMatching(/^Error parsing JSON from /),
        `${EXPLAINED}.`,
      ]);
    });
  });

  describe.each([
    ['a colon that is missing after a property name', '{"a" 1}'],
    ['a comma or a brace that is missing after a value', '{"a": 1 "b": 2}'],
    [
      'a text that ends after a value, where a comma or a brace should be',
      '{"a":1',
    ],
    ['a property name that is not a double-quoted string', '{a: 1}'],
    ['a comma that is followed by a brace', '{"a": 1,}'],
    ['a string that is not closed', '{"a": "x'],
    ['a bad escape', '{"a": "\\q"}'],
    ['text after the value', '{"a": 1} x'],
  ])('%s (the parser gives a position)', (_what, text) => {
    it('gives the position that the parser gives, in the text after the fill, and nothing else of the text', () => {
      let position: string | undefined;
      try {
        JSON.parse(text);
      } catch (e) {
        position = /at position (\d+)/.exec((e as Error).message)?.[1];
      }
      // the premise: V8 gives a position for this text (it differs between the versions of Node.js, so the case is skipped when it does not)
      if (position === undefined) return;

      const { error } = readAndWatch(text, 'state');

      expect(chainOf(error).map((e) => (e as Error).message)).toEqual([
        expect.stringMatching(/^Error parsing JSON from /),
        `${EXPLAINED} at position ${position}, counted in the text after its placeholders are filled.`,
      ]);
    });
  });

  it('gives the position of a file once it is filled, in the text after the fill', () => {
    const text = `{"z" "${FILL_SECRET}"}`;
    let position: string | undefined;
    try {
      JSON.parse(text);
    } catch (e) {
      position = /position (\d+)/.exec((e as Error).message)?.[1];
    }
    expect(position).toBeDefined();

    const { error } = readAndWatch(`{"z" "\${${FILL_NAMES.token}}"}`, 'state');

    expect(chainOf(error).map((e) => (e as Error).message)).toEqual([
      expect.stringMatching(/^Error parsing JSON from /),
      `${EXPLAINED} at position ${position}, counted in the text after its placeholders are filled.`,
    ]);
    expect(everythingOf(error)).not.toContain(FILL_SECRET_START);
  });

  it('reads a text that is JSON only after the fill, as it always did', () => {
    const state = makeFixedState();
    restore = holdFillValues(state, 'state', {
      [FILL_NAMES.document]: `{"_id":"the-id","z":${JSON.stringify(FILL_SECRET)}}`,
    });
    const file = nextFile();
    fs.writeFileSync(file, `\${${FILL_NAMES.document}}`);

    expect(readJsonFile({ filePath: file, state })).toEqual({
      _id: 'the-id',
      z: FILL_SECRET,
    });
  });
});
