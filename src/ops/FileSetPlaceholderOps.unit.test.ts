/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetPlaceholderOps
 *
 * `frodo.utils.fillFileSetPlaceholders` fills the text of a file as the pushes of file sets fill it: what it gives reads as what
 * a push reads, for the same text and the same values, and it fails where the push fails.
 *
 * Hermetic: made-up data, a tenant that is an axios adapter, a reader over memory.
 */
import { frodo } from '../lib/FrodoLib';
import { buildCapabilityInventory } from '../mcp/CapabilityRegistry';
import { type State } from '../shared/State';
import { routedTenant } from '../test/utils/AgentFamilyKit';
import {
  newState,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import FileSetPlaceholderOps from './FileSetPlaceholderOps';
import { FrodoError } from './FrodoError';
import { pushEndpointsConfig } from './IdmConfigOps';
import { keySetFillValues } from './internal/AgentKeySets';
import { mergeList, readFileSetJson } from './internal/FileSetEngine';

afterEach(restoreAdapter);

/** A value that a hostile holder of a variable could use to add a member to the object that holds it. */
const INJECTION = 'x", "description": "injected';

const VALUES: [string, string][] = [
  ['a quote', 'a "quoted" text'],
  ['a backslash that is no JSON escape', 'C:\\zion\\qa'],
  ['a backslash and an n, typed', 'one\\ntwo'],
  ['a newline and a tab', 'one\ntwo\tthree'],
  ['control characters and a lone surrogate', 'a\u0000b\u001fc\ud800d\u2028e'],
  ['the patterns of a replacement', "$& $1 $$ $` $'"],
  ['a placeholder of another name', 'see ${OTHER} here'],
  ['a member that would be added', INJECTION],
  ['a JSON object', '{"keys":[{"kty":"oct","k":"a\\"b"}]}'],
  ['an empty text', ''],
];

const b64 = (text: string): string => Buffer.from(text).toString('base64');

/** The method on a state that holds the values given. */
const fillOn = (env: Record<string, string>) => {
  const state = newState();
  state.setEnvs(env);
  const { fillFileSetPlaceholders } = FileSetPlaceholderOps(state);
  return { state, fill: fillFileSetPlaceholders };
};

/** What a call gives, or the message of what it throws. */
const outcomeOf = async (
  call: () => unknown
): Promise<{ data: unknown } | { fails: string }> => {
  try {
    return { data: await call() };
  } catch (error) {
    return { fails: (error as Error).message.split('\n')[0] };
  }
};

describe('fillFileSetPlaceholders: it reads as what a push reads', () => {
  const TEXTS: [string, string][] = [
    ['inside a string', '{"a": "${NAME}", "b": 1}'],
    ['in a key', '{"${NAME}": 1}'],
    ['twice in one string', '{"a": "${NAME} and ${NAME}"}'],
    ['after an escaped quote', '{"a": "say \\"${NAME}\\""}'],
    ['after an escaped backslash', '{"a": "c:\\\\", "b": "${NAME}"}'],
    ['next to an escaped placeholder', '{"a": "\\\\${NAME} ${NAME}"}'],
    ['decoded from Base64', '{"a": "${BASE64:ENCODED}"}'],
    ['for a whole value', '{"a": ${NAME}}'],
    ['not closed on its line', '{"a": "${NAME",\n"b": "${NAME}"}'],
    ['without a placeholder', '{"a": "\\\\${"}'],
  ];

  it.each(VALUES)('with %s', async (_what, value) => {
    const env = { NAME: value, ENCODED: b64(value) };
    for (const [where, text] of TEXTS) {
      const { state, fill } = fillOn(env);

      const filled = await outcomeOf(() => JSON.parse(fill(text)));
      const pushed = await outcomeOf(() =>
        readFileSetJson({
          reader: readerOf({ 'a.json': text }),
          path: 'a.json',
          state,
        })
      );

      if (where === 'in a key') {
        // a push reads more strictly than this fills: no member name holds a placeholder
        expect(pushed).toEqual({
          fails: 'The file a.json holds a placeholder in the name of a member.',
        });
        continue;
      }
      // the push names the file in front of what the parser says
      expect([where, 'fails' in filled]).toEqual([where, 'fails' in pushed]);
      if ('data' in pushed) {
        expect([where, filled]).toEqual([where, pushed]);
      }
    }
  });

  it('escapes inside a string only, and gives a text that need not be JSON', () => {
    const { fill } = fillOn({ NAME: 'a"b' });

    expect(fill('not json ${NAME} "${NAME}')).toBe('not json a"b "a\\"b');
  });

  it('is what the body of a push of the file holds', async () => {
    const tenant = routedTenant({
      'PUT *': ({ body }) => ({ data: body as never }),
    });
    tenant.state.setEnv('DESC', INJECTION);
    tenant.state.setEnv('N', '{"x":1}');
    // no script file: a JSON that refers to one has to be JSON before it is filled
    const text =
      '{"_id": "endpoint/zion", "description": "${DESC}", "jwkSet": "${N}", "w": ${N}}';
    const { description, jwkSet, w } = JSON.parse(
      FileSetPlaceholderOps(tenant.state).fillFileSetPlaceholders(text)
    );
    // the fill made no request
    expect(tenant.requests()).toEqual([]);

    await pushEndpointsConfig({
      reader: readerOf({ 'endpoints/zion/zion.json': text }),
      state: tenant.state,
    });

    const [put] = tenant.requests().filter(({ method }) => method === 'PUT');
    expect(put.body).toMatchObject({ description, jwkSet, w });
    expect({ description, jwkSet, w }).toEqual({
      description: INJECTION,
      jwkSet: '{"x":1}',
      w: { x: 1 },
    });
  });
});

describe('fillFileSetPlaceholders: a whole jwkSet', () => {
  const TEXTS = [
    '{"_id": "a", "jwkSet": "${N}"}',
    '{"_id": "a", "jwkSet": "${N}", "w": "in ${N}"}',
    '{"_id": "a", "jwkSet": "${N}", "w": ${N}}',
  ];
  const SETS = [
    '{"keys":[]}',
    '{\\"keys\\":[]}',
    '[1]',
    ...VALUES.map(([, v]) => v),
  ];

  /** The read of one file by the list read of a type with key sets. */
  const keySetRead = async (text: string, state: State) => {
    const [read] = await mergeList({
      folder: 'things',
      idPrefix: '',
      type: { key: 'zion', volume: 'bounded', secrets: 'none' as const },
      reader: readerOf({ 'things/a.json': text }),
      state,
      fillValuesOf: keySetFillValues,
    });
    return read;
  };

  it.each(TEXTS)(
    'fills %s as the read of a type with key sets and of a type without',
    async (text) => {
      for (const value of SETS) {
        const { state, fill } = fillOn({ N: value });

        const plain = await outcomeOf(() => JSON.parse(fill(text)));
        const pushedPlain = await outcomeOf(() =>
          readFileSetJson({
            reader: readerOf({ 'a.json': text }),
            path: 'a.json',
            state,
          })
        );
        expect([value, 'data' in plain]).toEqual([
          value,
          'data' in pushedPlain,
        ]);
        if ('data' in pushedPlain) expect(plain).toEqual(pushedPlain);

        const keyed = await outcomeOf(() =>
          JSON.parse(fill(text, { keySets: true }))
        );
        const read = await keySetRead(text, state);
        // the list read also refuses what a push refuses on top (an `_id`, a member name); only the text of a value is the fill's
        const parses = !/Error parsing JSON|is not one JSON value/.test(
          String(read.error)
        );
        expect([value, 'data' in keyed]).toEqual([value, parses]);
        if (read.object) expect(keyed).toEqual({ data: read.object });
      }
    }
  );

  it('takes a key set that was escaped by hand only with `keySets`', () => {
    const { fill } = fillOn({ N: '{\\"keys\\":[]}' });
    const jwkSetOf = (filled: string) => JSON.parse(filled).jwkSet;

    expect(jwkSetOf(fill(TEXTS[0], { keySets: true }))).toBe('{"keys":[]}');
    expect(jwkSetOf(fill(TEXTS[0]))).toBe('{\\"keys\\":[]}');
    expect(jwkSetOf(fill(TEXTS[0], { keySets: false }))).toBe(
      '{\\"keys\\":[]}'
    );
  });

  it('leaves the values of the state as they were, also when the fill fails', () => {
    // a key set that is not escaped yet: the fill holds another form of it while it runs
    const env = { N: '{"keys":[]}', OTHER: 'o' };
    const { state, fill } = fillOn(env);

    fill(TEXTS[0], { keySets: true });
    expect(state.getEnvs()).toEqual(env);
    expect(() =>
      fill('{"jwkSet": "${N}", "x": "${GONE}"}', { keySets: true })
    ).toThrow('GONE');
    expect(state.getEnvs()).toEqual(env);
  });
});

describe('fillFileSetPlaceholders: where the values come from and what fails', () => {
  it('fails for a name with no value with the error of the push, which holds no value', async () => {
    const env = { SECRET: 'zion-secret' };
    const text = '{"a": "${SECRET}", "b": "${GONE}"}';
    const { state, fill } = fillOn(env);

    const error = await outcomeOf(() => fill(text));
    const pushed = await outcomeOf(() =>
      readFileSetJson({
        reader: readerOf({ 'a.json': text }),
        path: 'a.json',
        state,
      })
    );

    expect(error).toEqual(pushed);
    expect(error).toEqual({ fails: 'No value found for placeholder "GONE"' });
    expect(() => fill(text)).toThrow(FrodoError);
  });

  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'has no value for %s unless one was set',
    (name) => {
      const { state, fill } = fillOn({});
      state.setUseProcessEnvironmentForPlaceholders(true);

      expect(() => fill(`{"a": "\${${name}}"}`)).toThrow(FrodoError);
      expect(() =>
        fill(`{"jwkSet": "\${${name}}"}`, { keySets: true })
      ).toThrow(FrodoError);
    }
  );

  it('takes the environment of the process only when the state says so', () => {
    const { state, fill } = fillOn({});
    process.env.ZZ_FILL_VALUE = INJECTION;
    try {
      expect(() => fill('"${ZZ_FILL_VALUE}"')).toThrow(FrodoError);
      state.setUseProcessEnvironmentForPlaceholders(true);
      expect(JSON.parse(fill('"${ZZ_FILL_VALUE}"'))).toBe(INJECTION);
    } finally {
      delete process.env.ZZ_FILL_VALUE;
    }
  });

  it.each([undefined, null, 7, Buffer.from('zion'), { matchAll: () => [] }])(
    'refuses %s in the place of the text',
    (content) => {
      const { fill } = fillOn({});

      const call = () => fill(content as unknown as string);

      expect(call).toThrow(FrodoError);
      expect(call).toThrow('The content to fill is not a string.');
    }
  );
});

describe('frodo.utils.fillFileSetPlaceholders', () => {
  it('fills from the state of its own instance', () => {
    const instance = frodo.createInstance({
      host: 'https://sample.invalid/am',
    });
    instance.state.setEnv('NAME', 'a "b"');

    expect(instance.utils.fillFileSetPlaceholders('"${NAME}"')).toBe(
      '"a \\"b\\""'
    );
    expect(() => frodo.utils.fillFileSetPlaceholders('"${NAME}"')).toThrow(
      'NAME'
    );
  });

  it('is not a tool of the MCP server: what it gives holds the values', () => {
    const ids = buildCapabilityInventory(frodo).map(({ id }) => id);

    expect(ids).toContain('utils.unescapePlaceholders');
    expect(ids).not.toContain('utils.fillFileSetPlaceholders');
  });
});
