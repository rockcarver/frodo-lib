/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ScriptOps.scriptsAnyLanguage
 *
 * What a push of the scripts as a file set (`pushScriptsConfig` and `mergeScriptsConfig` in `src/ops/ScriptOps.ts`) does with a
 * script of a language other than JavaScript, and what it never does: it takes the language from the JSON file of the script
 * and the text from the file that the JSON refers to, whatever the ending of that file is, and it never infers the one from
 * the other. A tree whose Groovy texts are in `.js` files (the tree of an earlier pull, or of another tool), a tree whose Groovy
 * texts are in `.groovy` files and a tree of both must push the same way. The tests say nothing of how a pull names the
 * text file of a script: they hold for every ending that a pull may write.
 *
 * Hostile values of the `language` member are compared with the result for a JavaScript script, which is the oracle: the same
 * outcomes, the same requests, the same file read, and the value sent as the file held it.
 *
 * Hermetic: made-up scripts of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amRealm,
  routedTenant,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import {
  esvListRoutes,
  everythingOf,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { decode, encode } from '../utils/Base64Utils';
import { FrodoError } from './FrodoError';
import { type ListRead } from './internal/FileSetEngine';
import { mergeScriptsConfig, pushScriptsConfig } from './ScriptOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  dirname(fileURLToPath(import.meta.url)),
  '../test/golden/scripts'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
/** The Groovy script of the golden entities, as the tenant answers it. */
const GROOVY_ENTITY = ENTITIES.alpha.find(
  ({ language }) => language === 'GROOVY'
) as Record<string, unknown>;
/** A JavaScript script of the golden entities, as the tenant answers it. */
const JAVASCRIPT_ENTITY = ENTITIES.alpha[2];

/**
 * The script as a tenant holds it after a pull and a push: a text ends with the newline that the files of a pull always have, so
 * that the text of the file and the text of the tenant are one text.
 * @param {Record<string, unknown>} entity the script as the tenant answers it
 * @returns {Record<string, unknown>} the same script, with a newline at the end of its text
 */
function endingWithNewline(
  entity: Record<string, unknown>
): Record<string, unknown> {
  const text = decode(entity.script as string);
  return {
    ...entity,
    script: encode(text.endsWith('\n') ? text : `${text}\n`),
  };
}

const READ = (realm: string, id: string) =>
  `GET ${amRealm(realm)}/scripts/${id}`;
const PUT = (realm: string, id: string) =>
  `PUT ${amRealm(realm)}/scripts/${id}`;
const FOLDER = (realm: string) => `realms/${realm}/scripts`;
const CONFIG = (realm: string, id: string) =>
  `${FOLDER(realm)}/scripts-config/${id}.json`;

const A = 'a1000000-0000-4000-8000-0000000000a1';
const B = 'a1000000-0000-4000-8000-0000000000b2';
const C = 'a1000000-0000-4000-8000-0000000000c3';

/** A text of Groovy that is not a text of JavaScript, with a tab, a Windows line break and a character outside ASCII. */
const GROOVY_TEXT = 'def who = "Neo"\r\n\tprintln "Schlüssel ${who}"\nwho\n';

type TreeOptions = {
  name?: string;
  context?: string;
  /** The reference to the text, relative to the folder of the scripts; `scripts-content/<context>/<name>.js` when left out. */
  reference?: string;
  /** The `language` member of the JSON, `GROOVY` when left out; `undefined` leaves the member out. */
  language?: unknown;
  text?: string;
  /** The text of a second file, next to the first one, that the reference does not name: it must never be read. */
  decoy?: { reference: string; text: string };
  more?: Record<string, unknown>;
};

/**
 * The files of a script that has a language as a pull may write them: its JSON, and the text of its script.
 * @param {string} realm the realm
 * @param {string} id the id of the script
 * @param {TreeOptions} options what differs from a Groovy script whose text is in a `.js` file
 * @returns {Record<string, string>} the text of each file, by path
 */
function treeOf(
  realm: string,
  id: string,
  options: TreeOptions = {}
): Record<string, string> {
  const {
    name = 'Matrix Groovy',
    context = 'AUTHENTICATION_SERVER_SIDE',
    text = GROOVY_TEXT,
    decoy,
    more = {},
  } = options;
  const reference =
    options.reference ?? `scripts-content/${context}/${name}.js`;
  const language = Object.hasOwn(options, 'language')
    ? options.language
    : 'GROOVY';
  const files: Record<string, string> = {
    [CONFIG(realm, id)]: `${JSON.stringify(
      {
        _id: id,
        name,
        description: '',
        default: false,
        language,
        context,
        script: { file: reference },
        ...more,
      },
      null,
      2
    )}\n`,
    [`${FOLDER(realm)}/${reference}`]: text,
  };
  if (decoy) files[`${FOLDER(realm)}/${decoy.reference}`] = decoy.text;
  return files;
}

/**
 * The files of a script of the golden entities, with the reference given: its JSON as the entity holds it (without `_rev`) and
 * its text, decoded, with a newline at the end when the text of the entity has none (a file of a pull always ends with one).
 * @param {string} realm the realm
 * @param {Record<string, unknown>} entity the script as the tenant answers it
 * @param {string} reference the reference to the text
 * @returns {Record<string, string>} the text of each file, by path
 */
function filesOfEntity(
  realm: string,
  entity: Record<string, unknown>,
  reference: string
): Record<string, string> {
  const { _rev: _unused, ...members } = entity;
  const text = decode(entity.script as string);
  return {
    [CONFIG(realm, entity._id as string)]: `${JSON.stringify(
      { ...members, script: { file: reference } },
      null,
      2
    )}\n`,
    [`${FOLDER(realm)}/${reference}`]: text.endsWith('\n') ? text : `${text}\n`,
  };
}

/**
 * A tenant that writes scripts: it answers a read of a script with what it holds (a script that it does not hold is not found), and
 * every write with the body that it got.
 * @param {Record<string, unknown>} held what the tenant holds, by the path of the read of the script
 * @returns {RoutedTenant} the tenant
 */
function writingTenant(held: Record<string, unknown> = {}): RoutedTenant {
  return routedTenant(
    {
      ...esvListRoutes([]),
      'GET *': { status: 404, data: { code: 404, message: 'Not Found' } },
      'PUT *': ({ body }) => ({ data: body as never }),
      ...Object.fromEntries(
        Object.entries(held).map(([path, value]) => [
          `GET ${path}`,
          { data: value as never },
        ])
      ),
    },
    { scope: SCOPE_WITH_ESV_READ }
  );
}

/** The bodies of the requests that wrote a script, in the order of the writes. */
const putBodies = (tenant: RoutedTenant) =>
  tenant
    .requests()
    .filter(({ method }) => method === 'PUT')
    .map(({ body }) => body as Record<string, unknown>);

/** The path of a read of a script in the form that `writingTenant` takes, for a script that the tenant holds. */
const heldAt = (realm: string, id: string) =>
  READ(realm, id).slice('GET '.length);

describe('a push of a Groovy script reads the file that its JSON refers to, whatever the ending of the file', () => {
  it.each([
    ['`.js`, the tree of an earlier pull', 'Matrix Groovy.js'],
    ['`.groovy`', 'Matrix Groovy.groovy'],
    ['`.GROOVY`, in capitals', 'Matrix Groovy.GROOVY'],
    ['`.txt`', 'Matrix Groovy.txt'],
    ['`.kt`, of no language that a tenant has', 'Matrix Groovy.kt'],
    ['no ending at all', 'Matrix Groovy'],
    ['a dot at the end', 'Matrix Groovy.'],
  ])(
    'when it ends in %s: the text is read, one PUT writes the script with the language of the JSON and the text as base64, and the member `script` is the text, not a reference',
    async (_why, file) => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(
          treeOf('alpha', A, { reference: `scripts-content/x/${file}` })
        ),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: `alpha/${A}` }]);
      expect(
        tenant.seen().filter((line) => !line.includes('/environment/'))
      ).toEqual([READ('alpha', A), PUT('alpha', A)]);
      const [body] = putBodies(tenant);
      expect(body.language).toBe('GROOVY');
      expect(body.script).toBe(encode(GROOVY_TEXT));
      expect(
        Buffer.from(body.script as string, 'base64').toString('utf8')
      ).toBe(GROOVY_TEXT);
      expect(body.name).toBe('Matrix Groovy');
      expect(body.context).toBe('AUTHENTICATION_SERVER_SIDE');
    }
  );

  it('reads the file of the reference and not the file of the other ending that lies next to it, in both directions', async () => {
    for (const [reference, other] of [
      ['scripts-content/x/S.js', 'scripts-content/x/S.groovy'],
      ['scripts-content/x/S.groovy', 'scripts-content/x/S.js'],
    ]) {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(
          treeOf('alpha', A, {
            reference,
            text: 'the text of the reference\n',
            decoy: { reference: other, text: 'the text of the other file\n' },
          })
        ),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: `alpha/${A}` }]);
      expect(
        putBodies(tenant).map(({ script }) => decode(script as string))
      ).toEqual(['the text of the reference\n']);
    }
  });

  it('writes the text as it is in the file, byte for byte: the tab, the Windows line break, the `${` and a character outside ASCII stay, and no placeholder is filled', async () => {
    const tenant = writingTenant();
    tenant.state.setEnv('who', 'a-value-that-must-not-appear');
    const text = 'def a = "${who}"\r\n\tprintln "ü"';

    await pushScriptsConfig({
      reader: readerOf(
        treeOf('alpha', A, {
          reference: 'scripts-content/x/S.groovy',
          text,
        })
      ),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(
      putBodies(tenant).map(({ script }) => decode(script as string))
    ).toEqual([text]);
  });

  it('encodes a Groovy text that happens to be valid base64: it is a text, and `updateScript` would take it for an encoded one', async () => {
    const tenant = writingTenant();

    await pushScriptsConfig({
      reader: readerOf(treeOf('alpha', A, { text: 'abcd' })),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(putBodies(tenant).map(({ script }) => script)).toEqual([
      encode('abcd'),
    ]);
    expect(encode('abcd')).not.toBe('abcd');
  });

  it('takes a Groovy text that is a list of lines in the JSON for what it is: a reference is required, and a text in the JSON is refused', async () => {
    const files = treeOf('alpha', A);
    files[CONFIG('alpha', A)] = JSON.stringify({
      _id: A,
      name: 'Matrix Groovy',
      language: 'GROOVY',
      script: ['def a = 1', 'a'],
    });

    const [read] = (
      await mergeScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        state: writingTenant().state,
      })
    ).alpha;

    expect(read.object).toBeUndefined();
    expect(read.error).toBeInstanceOf(FrodoError);
    expect(everythingOf(read.error)).toContain(
      'its script is not a reference to a file'
    );
  });

  it('writes nothing for a Groovy script that is identical to the tenant, whatever the ending of its file, and one PUT for a text that differs', async () => {
    const entity = endingWithNewline(GROOVY_ENTITY);
    for (const ending of ['.js', '.groovy', '.txt']) {
      const identical = writingTenant({
        [heldAt('alpha', entity._id as string)]: entity,
      });

      const same = await pushScriptsConfig({
        reader: readerOf(
          filesOfEntity('alpha', entity, `scripts-content/x/S${ending}`)
        ),
        realm: 'alpha',
        state: identical.state,
      });

      expect(same).toEqual([{ id: `alpha/${entity._id}` }]);
      expect(putBodies(identical)).toEqual([]);

      const changed = writingTenant({
        [heldAt('alpha', entity._id as string)]: {
          ...entity,
          script: encode('what the tenant held before\n'),
        },
      });

      await pushScriptsConfig({
        reader: readerOf(
          filesOfEntity('alpha', entity, `scripts-content/x/S${ending}`)
        ),
        realm: 'alpha',
        state: changed.state,
      });

      expect(putBodies(changed).map(({ language }) => language)).toEqual([
        'GROOVY',
      ]);
    }
  });

  it('writes a Groovy text that the tenant holds without the newline at the end that a file has once, and nothing the next time: the newline is the only difference', async () => {
    const entity = GROOVY_ENTITY;
    expect(decode(entity.script as string).endsWith('\n')).toBe(false);
    const files = filesOfEntity(
      'alpha',
      entity,
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy'
    );
    const first = writingTenant({
      [heldAt('alpha', entity._id as string)]: entity,
    });

    await pushScriptsConfig({
      reader: readerOf(files),
      realm: 'alpha',
      state: first.state,
    });

    const [sent] = putBodies(first);
    expect(decode(sent.script as string)).toBe(
      `${decode(entity.script as string)}\n`
    );
    const second = writingTenant({
      [heldAt('alpha', entity._id as string)]: sent,
    });

    await pushScriptsConfig({
      reader: readerOf(files),
      realm: 'alpha',
      state: second.state,
    });

    expect(putBodies(second)).toEqual([]);
  });

  it('reads the text of a Groovy script that a selection names, and of no other, whatever the ending', async () => {
    const files = {
      ...treeOf('alpha', A, {
        name: 'One',
        reference: 'scripts-content/x/One.js',
      }),
      ...treeOf('alpha', B, {
        name: 'Two',
        reference: 'scripts-content/x/Two.groovy',
      }),
    };
    for (const [select, written] of [
      [{ id: A }, [A]],
      [{ id: B }, [B]],
      [{ name: 'Two' }, [B]],
      [{ prefixes: ['On'] }, [A]],
    ] as const) {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select,
        state: tenant.state,
      });

      expect(putBodies(tenant).map(({ _id }) => _id)).toEqual([...written]);
      expect(outcomes.filter(({ error }) => error !== undefined)).toEqual([]);
    }
  });
});

describe('a push never takes the language from the ending of a file, or the ending from the language', () => {
  it.each([
    ['JAVASCRIPT', 'scripts-content/x/S.groovy'],
    ['JAVASCRIPT', 'scripts-content/x/S.js'],
    ['GROOVY', 'scripts-content/x/S.js'],
    ['GROOVY', 'scripts-content/x/S.groovy'],
    ['KOTLIN', 'scripts-content/x/S.js'],
    ['KOTLIN', 'scripts-content/x/S.groovy'],
  ])(
    'sends the language %s of the JSON for a text in %s',
    async (language, reference) => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(treeOf('alpha', A, { language, reference })),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: `alpha/${A}` }]);
      expect(putBodies(tenant).map((body) => body.language)).toEqual([
        language,
      ]);
    }
  );

  it.each([
    ['a text in a `.groovy` file', 'scripts-content/x/S.groovy'],
    ['a text in a `.js` file', 'scripts-content/x/S.js'],
    ['a text in a file without an ending', 'scripts-content/x/S'],
  ])(
    'sends a script whose JSON has no `language` without one, for %s: the ending is not turned into a language',
    async (_why, reference) => {
      const tenant = writingTenant();

      const outcomes = await pushScriptsConfig({
        reader: readerOf(
          treeOf('alpha', A, { language: undefined, reference })
        ),
        realm: 'alpha',
        state: tenant.state,
      });

      expect(outcomes).toEqual([{ id: `alpha/${A}` }]);
      const [body] = putBodies(tenant);
      expect(Object.hasOwn(body, 'language')).toBe(false);
      expect(body.script).toBe(encode(GROOVY_TEXT));
    }
  );

  it('does not refuse a script because the ending of its file and its language disagree: the outcome, the requests and the body are those of a script whose ending agrees', async () => {
    const run = async (reference: string) => {
      const tenant = writingTenant();
      const outcomes = await pushScriptsConfig({
        reader: readerOf(
          treeOf('alpha', A, { language: 'JAVASCRIPT', reference })
        ),
        realm: 'alpha',
        state: tenant.state,
      });
      return { outcomes, seen: tenant.seen(), bodies: putBodies(tenant) };
    };

    const agree = await run('scripts-content/x/S.js');
    const disagree = await run('scripts-content/x/S.groovy');

    expect(agree.outcomes).toEqual([{ id: `alpha/${A}` }]);
    expect(agree.bodies).toHaveLength(1);
    expect(disagree).toEqual(agree);
  });
});

describe('a tree of both layouts', () => {
  /** The three scripts as a tenant holds them after a pull: Groovy for `A` and `B`, JavaScript for `C`, each text ending with a newline. */
  const SCRIPTS: Record<string, Record<string, unknown>> = {
    [A]: endingWithNewline({ ...GROOVY_ENTITY, _id: A, name: 'Old Groovy' }),
    [B]: endingWithNewline({ ...GROOVY_ENTITY, _id: B, name: 'New Groovy' }),
    [C]: endingWithNewline({ ...JAVASCRIPT_ENTITY, _id: C, name: 'Plain' }),
  };
  /** Groovy in `.js` (the old layout), Groovy in `.groovy`, and JavaScript in `.js`. */
  const mixed = (): Record<string, string> => ({
    ...filesOfEntity(
      'alpha',
      SCRIPTS[A],
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Old Groovy.js'
    ),
    ...filesOfEntity(
      'alpha',
      SCRIPTS[B],
      'scripts-content/AUTHENTICATION_SERVER_SIDE/New Groovy.groovy'
    ),
    ...filesOfEntity(
      'alpha',
      SCRIPTS[C],
      'scripts-content/POLICY_CONDITION/Plain.js'
    ),
  });
  /** A tenant that holds the scripts given as they are, and the others not at all. */
  const holding = (...ids: string[]): RoutedTenant =>
    writingTenant(
      Object.fromEntries(ids.map((id) => [heldAt('alpha', id), SCRIPTS[id]]))
    );
  const outcomesOf = (...ids: string[]) =>
    ids.map((id) => ({ id: `alpha/${id}` }));

  it('writes the three scripts, one PUT each in the order of the ids, each with the language of its own JSON and its own text', async () => {
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf(mixed()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual(outcomesOf(A, B, C));
    expect(
      tenant.seen().filter((line) => !line.includes('/environment/'))
    ).toEqual([A, B, C].flatMap((id) => [READ('alpha', id), PUT('alpha', id)]));
    expect(
      putBodies(tenant).map(({ _id, language, name }) => [_id, language, name])
    ).toEqual([
      [A, 'GROOVY', 'Old Groovy'],
      [B, 'GROOVY', 'New Groovy'],
      [C, 'JAVASCRIPT', 'Plain'],
    ]);
    expect(putBodies(tenant).map(({ script }) => script)).toEqual(
      [A, B, C].map((id) => SCRIPTS[id].script)
    );
  });

  it('writes nothing for the scripts that the tenant holds unchanged, whichever layout their text has, and writes the one that differs', async () => {
    const tenant = writingTenant({
      [heldAt('alpha', A)]: SCRIPTS[A],
      [heldAt('alpha', B)]: SCRIPTS[B],
      [heldAt('alpha', C)]: {
        ...SCRIPTS[C],
        script: encode('what the tenant held before\n'),
      },
    });

    const outcomes = await pushScriptsConfig({
      reader: readerOf(mixed()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual(outcomesOf(A, B, C));
    expect(putBodies(tenant).map(({ _id }) => _id)).toEqual([C]);
  });

  it('writes nothing at all when the tenant holds all three unchanged: the ending of a file is not a difference', async () => {
    const tenant = holding(A, B, C);

    const outcomes = await pushScriptsConfig({
      reader: readerOf(mixed()),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual(outcomesOf(A, B, C));
    expect(putBodies(tenant)).toEqual([]);
    expect(
      tenant.seen().filter((line) => !line.includes('/environment/'))
    ).toEqual([A, B, C].map((id) => READ('alpha', id)));
  });

  it('gives the error to the one script whose text file is missing and pushes the others, whatever their ending', async () => {
    const files = mixed();
    delete files[
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/New Groovy.groovy`
    ];
    const tenant = writingTenant();

    const outcomes = await pushScriptsConfig({
      reader: readerOf(files),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(
      outcomes.filter(({ error }) => error !== undefined).map(({ id }) => id)
    ).toEqual([CONFIG('alpha', B)]);
    expect(
      outcomes.filter(({ error }) => error === undefined).map(({ id }) => id)
    ).toEqual(outcomesOf(A, C).map(({ id }) => id));
    expect(putBodies(tenant).map(({ _id }) => _id)).toEqual([A, C]);
  });

  it('reads the files of the three, each with its text, in the order of the paths of the JSON files', async () => {
    const merged = await mergeScriptsConfig({
      reader: readerOf(mixed()),
      realm: 'alpha',
      state: writingTenant().state,
    });

    expect(merged.alpha.map(({ id }) => id)).toEqual([A, B, C]);
    expect(
      merged.alpha.map(({ object }) => [object?.language, object?.script])
    ).toEqual([
      ['GROOVY', decode(SCRIPTS[A].script as string)],
      ['GROOVY', decode(SCRIPTS[B].script as string)],
      ['JAVASCRIPT', decode(SCRIPTS[C].script as string)],
    ]);
  });
});

describe('a hostile `language` member, with the script that has the language JavaScript as the oracle', () => {
  const HOSTILE: [string, unknown][] = [
    ['an array', ['GROOVY']],
    ['an object', { language: 'GROOVY' }],
    ['a number', 7],
    ['null', null],
    ['true', true],
    ['an empty text', ''],
    ['a text of 70,000 characters', 'G'.repeat(70_000)],
    ['the text __proto__', '__proto__'],
    ['groovy in lower case', 'groovy'],
    ['Groovy with a capital', 'Groovy'],
    ['GROOVY with a blank', 'GROOVY '],
    ['a language that the tenant does not know', 'KOTLIN'],
    ['a path', '../../x.groovy'],
    ['text with a line break and a NUL', 'GROOVY\n\u0000'],
  ];
  const ENDINGS = ['scripts-content/x/S.js', 'scripts-content/x/S.groovy'];

  /** One push of a script whose language is the value, with two files next to each other: the one of the reference and its twin. */
  const pushed = async (language: unknown, reference: string) => {
    const [twin] = ENDINGS.filter((other) => other !== reference);
    const tenant = writingTenant();
    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        treeOf('alpha', A, {
          language,
          reference,
          text: `the text of ${reference}\n`,
          decoy: { reference: twin, text: `the text of ${twin}\n` },
        })
      ),
      realm: 'alpha',
      state: tenant.state,
    });
    return {
      outcomes,
      seen: tenant.seen(),
      bodies: putBodies(tenant),
    };
  };

  it.each(
    HOSTILE.flatMap(([why, value]) =>
      ENDINGS.map((reference): [string, unknown, string] => [
        why,
        value,
        reference,
      ])
    )
  )(
    'gives the outcome, the requests and the text of a JavaScript script, and sends the value as it is, when it is %s and the file is %s',
    async (_why, value, reference) => {
      const oracle = await pushed('JAVASCRIPT', reference);
      const got = await pushed(value, reference);

      expect(oracle.outcomes).toEqual([{ id: `alpha/${A}` }]);
      expect(got.outcomes).toEqual(oracle.outcomes);
      expect(got.seen).toEqual(oracle.seen);
      expect(got.bodies).toHaveLength(1);
      const { language, ...sent } = got.bodies[0];
      const { language: _oracleLanguage, ...oracleSent } = oracle.bodies[0];
      expect(sent).toEqual(oracleSent);
      expect(decode(sent.script as string)).toBe(`the text of ${reference}\n`);
      expect(language).toEqual(value);
    }
  );

  it('keeps a `__proto__` member of the JSON out of the language and the file that are used, as it does for a JavaScript script', async () => {
    const withProto = (language: string): Record<string, string> => {
      const files = treeOf('alpha', A, {
        language,
        reference: 'scripts-content/x/S.groovy',
        decoy: { reference: 'scripts-content/x/S.js', text: 'the decoy\n' },
      });
      // JSON.parse makes a member of this name an own member of the object, which spreads and copies must not turn into a prototype
      files[CONFIG('alpha', A)] = files[CONFIG('alpha', A)].replace(
        '{',
        '{\n  "__proto__": { "language": "KOTLIN", "script": { "file": "scripts-content/x/S.js" } },'
      );
      return files;
    };
    const run = async (language: string) => {
      const tenant = writingTenant();
      const outcomes = await pushScriptsConfig({
        reader: readerOf(withProto(language)),
        realm: 'alpha',
        state: tenant.state,
      });
      return { outcomes, seen: tenant.seen(), bodies: putBodies(tenant) };
    };

    const oracle = await run('JAVASCRIPT');
    const got = await run('GROOVY');

    expect(got.outcomes).toEqual(oracle.outcomes);
    expect(got.seen).toEqual(oracle.seen);
    expect(got.bodies).toHaveLength(oracle.bodies.length);
    for (const [body, oracleBody] of [[got.bodies[0], oracle.bodies[0]]]) {
      expect(body.language).toBe('GROOVY');
      expect(oracleBody.language).toBe('JAVASCRIPT');
      expect({ ...body, language: undefined }).toEqual({
        ...oracleBody,
        language: undefined,
      });
      expect(decode(body.script as string)).toBe(GROOVY_TEXT);
    }
    expect(Object.hasOwn(Object.prototype, 'language')).toBe(false);
    expect(({} as Record<string, unknown>).language).toBeUndefined();
  });

  it.each([
    ['leaves the folder of the scripts', '../../bravo/scripts/x'],
    ['leaves the folder with a backslash', '..\\..\\x'],
    ['is an absolute path', '/etc/passwd'],
    ['starts with a drive letter', 'C:\\x'],
    ['holds a control character', 'scripts-content/x/a\u0001b'],
  ])(
    'refuses a reference that %s with a `.groovy` ending as it does with a `.js` ending, and no message holds the reference',
    async (_why, stem) => {
      const reads: ListRead[][] = [];
      for (const ending of ['.js', '.groovy']) {
        const files = treeOf('alpha', A);
        files[CONFIG('alpha', A)] = files[CONFIG('alpha', A)].replace(
          /"file": ".*"/,
          `"file": ${JSON.stringify(`${stem}${ending}`)}`
        );
        reads.push(
          (
            await mergeScriptsConfig({
              reader: readerOf(files),
              realm: 'alpha',
              state: writingTenant().state,
            })
          ).alpha
        );
      }

      const [js, groovy] = reads.map(([read]) => read);
      expect(js.object).toBeUndefined();
      expect(groovy.object).toBeUndefined();
      expect(groovy.error).toBeInstanceOf(FrodoError);
      expect(groovy.id).toBe(js.id);
      expect((groovy.error as FrodoError).message).toBe(
        (js.error as FrodoError).message
      );
      expect(everythingOf(groovy.error)).not.toContain(stem);
    }
  );
});
