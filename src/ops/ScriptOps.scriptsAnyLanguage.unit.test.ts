/**
 * Run tests
 *
 *        npm run test:only -- src/ops/ScriptOps.scriptsAnyLanguage
 *
 * What a push of the scripts as a file set (`pushScriptsConfig` and `mergeScriptsConfig` in `src/ops/ScriptOps.ts`) does with a
 * script of a language other than JavaScript, and what it never does: it takes the language from the JSON file of the script
 * and the text from the file that the JSON refers to, whatever the ending of that file is, and it never infers the one from
 * the other. A tree whose Groovy texts are in `.js` files (the tree of an earlier pull, or of another tool), a tree whose Groovy
 * texts are in `.groovy` files and a tree of both must push the same way. The push tests say nothing of how a pull names the
 * text file of a script: they hold for every ending that a pull may write.
 *
 * The pull and the split give every script two files, whatever its language: the text of a script whose language is exactly
 * `GROOVY` is in a file that ends in `.groovy`, and the text of every other script, of any other text as the language or of none,
 * in a file that ends in `.js`; the language is kept in the configuration as the tenant has it, and the name of the text file is
 * budgeted for the ending that it gets. A script whose language is a value of its own that is not a text (a number, a list, an
 * object, a symbol, a big integer) is a `not-of-type` finding with no file, and never a throw.
 *
 * Hostile values of the `language` member are compared with the result for a JavaScript script, which is the oracle: the same
 * outcomes, the same requests, the same file read, and the value sent as the file held it; the same files, with the ending that
 * the language gives, for a pull.
 *
 * Hermetic: made-up scripts of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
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
import { withPollutedPrototype } from '../test/utils/JourneysKit';
import { decode, encode } from '../utils/Base64Utils';
import { encodedName, nameInFolder } from '../utils/FileSetPathUtils';
import { FrodoError } from './FrodoError';
import { type ListRead } from './internal/FileSetEngine';
import {
  mergeScriptsConfig,
  pullScriptsConfig,
  pushScriptsConfig,
  splitScriptsConfig,
} from './ScriptOps';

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

// ── The pull and the split ──────────────────────────────────────────────────────────────────────────────────────────────

const TEXT = 'outcome = "true";\n';

/** What stands for a script that has no `language` member at all. */
const NO_LANGUAGE = Symbol('no language');

/** A script as the tenant answers the list, whose language is the value given (`NO_LANGUAGE` leaves the member out). */
function entryOf(
  id: string,
  name: unknown,
  language: unknown = 'JAVASCRIPT',
  more: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    _id: id,
    name,
    description: '',
    default: false,
    ...(language === NO_LANGUAGE ? {} : { language }),
    context: 'AUTHENTICATION_SERVER_SIDE',
    script: encode(TEXT),
    ...more,
  };
}

/** The split of the scripts of one realm. */
const splitOf = (...entries: unknown[]) =>
  splitScriptsConfig({ scripts: { alpha: entries } });

/** The path of a file of a split, by what it ends with. */
const pathOf = (result: ReturnType<typeof splitOf>, ending: string) =>
  result.fileSet.files
    .map(({ path }) => path)
    .filter((path) => path.endsWith(ending));

/** The configuration of the script of a split, parsed, and the text of its text file. */
const configAndText = (result: ReturnType<typeof splitOf>) => {
  const config = result.fileSet.files.find(({ path }) =>
    path.endsWith('.json')
  );
  const text = result.fileSet.files.find(({ path }) => !path.endsWith('.json'));
  return {
    config: JSON.parse(config?.content as string) as Record<string, unknown>,
    textPath: text?.path as string,
    text: text?.content as string,
  };
};

describe('the text file of a script that a split gives', () => {
  it('ends in `.groovy` for the language GROOVY and in `.js` for JavaScript, and the reference in the configuration is the path of the text file', () => {
    const groovy = splitOf(entryOf(A, 'Matrix Groovy', 'GROOVY'));
    const javascript = splitOf(entryOf(A, 'Matrix Groovy', 'JAVASCRIPT'));

    expect(groovy.findings).toEqual([]);
    expect(javascript.findings).toEqual([]);
    expect(groovy.fileSet.files).toHaveLength(2);
    const g = configAndText(groovy);
    const j = configAndText(javascript);
    expect(g.textPath).toBe(
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy`
    );
    expect(j.textPath).toBe(
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.js`
    );
    expect(g.config.script).toEqual({
      file: 'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
    });
    expect(
      `${FOLDER('alpha')}/${(g.config.script as { file: string }).file}`
    ).toBe(g.textPath);
    expect(g.config.language).toBe('GROOVY');
    expect(j.config.language).toBe('JAVASCRIPT');
    expect(g.text).toBe(TEXT);
    expect(g.text).toBe(j.text);
  });

  it('writes a default Groovy script, as it writes a default JavaScript script', () => {
    const result = splitOf(
      entryOf(A, 'Social Profile Mapping', 'GROOVY', { default: true })
    );

    expect(result.findings).toEqual([]);
    expect(pathOf(result, '.groovy')).toHaveLength(1);
    expect(configAndText(result).config.default).toBe(true);
  });

  const LANGUAGES: [string, unknown][] = [
    ['JAVASCRIPT', 'JAVASCRIPT'],
    ['no language', NO_LANGUAGE],
    ['JAVA', 'JAVA'],
    ['KOTLIN, a language that the tenant does not know', 'KOTLIN'],
    ['groovy in lower case', 'groovy'],
    ['Groovy with a capital', 'Groovy'],
    ['GROOVY with a blank', 'GROOVY '],
    ['GROOVY with a line break', 'GROOVY\n'],
    ['an empty text', ''],
    ['the text __proto__', '__proto__'],
    ['a path', '../../x'],
    ['a text of 70,000 characters', 'G'.repeat(70_000)],
  ];

  it.each(LANGUAGES)(
    'ends in `.js` for %s, with the same files as a JavaScript script, and keeps the language in the configuration as it is',
    (_why, language) => {
      const oracle = splitOf(entryOf(A, 'Sample', 'JAVASCRIPT'));
      const got = splitOf(entryOf(A, 'Sample', language));

      expect(got.findings).toEqual(oracle.findings);
      expect(got.fileSet.files.map(({ path }) => path)).toEqual(
        oracle.fileSet.files.map(({ path }) => path)
      );
      expect(pathOf(got, '.groovy')).toEqual([]);
      const { config, text } = configAndText(got);
      const { config: oracleConfig, text: oracleText } = configAndText(oracle);
      expect(text).toBe(oracleText);
      expect(Object.hasOwn(config, 'language')).toBe(language !== NO_LANGUAGE);
      if (language !== NO_LANGUAGE) expect(config.language).toEqual(language);
      delete config.language;
      delete oracleConfig.language;
      expect(config).toEqual(oracleConfig);
    }
  );

  const NOT_A_TEXT: [string, unknown][] = [
    ['a big integer', BigInt(7)],
    [
      'a big integer that is the text of GROOVY as a number',
      BigInt('0x47524f4f5659'),
    ],
    ['a symbol', Symbol('GROOVY')],
    ['the number 7', 7],
    ['the number 0', 0],
    ['NaN', Number.NaN],
    ['true', true],
    ['false', false],
    ['null', null],
    ['a list that holds GROOVY', ['GROOVY']],
    ['an empty list', []],
    ['a list with a hole', new Array(3)],
    ['an object that holds GROOVY', { language: 'GROOVY' }],
    ['an object with no member', {}],
    ['a text object that holds GROOVY', new String('GROOVY')],
    ['a function', () => 'GROOVY'],
  ];

  it.each(NOT_A_TEXT)(
    'is a `not-of-type` finding and has no file when its language is %s, and never a throw, and the scripts next to it are written',
    (_why, language) => {
      const result = splitOf(
        entryOf(A, 'First', 'JAVASCRIPT'),
        entryOf(B, 'Odd', language),
        entryOf(C, 'Third', 'GROOVY')
      );

      expect(result.findings).toEqual([
        {
          kind: 'not-of-type',
          id: `alpha/${B}`,
          message: 'its language is not a text',
        },
      ]);
      expect(result.fileSet.files.map(({ path }) => path).sort()).toEqual(
        [
          CONFIG('alpha', A),
          CONFIG('alpha', C),
          `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/First.js`,
          `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Third.groovy`,
        ].sort()
      );
    }
  );

  it('looks only at a `language` that the script holds itself, as a plain value: an accessor, a member that does not show among the keys and one that only the prototype holds give `.js`, and an own plain `GROOVY` gives `.groovy`', async () => {
    const accessor = entryOf(A, 'Sample', NO_LANGUAGE);
    Object.defineProperty(accessor, 'language', {
      get: () => 'GROOVY',
      enumerable: true,
      configurable: true,
    });
    const hidden = entryOf(A, 'Sample', NO_LANGUAGE);
    Object.defineProperty(hidden, 'language', {
      value: 'GROOVY',
      enumerable: false,
      configurable: true,
      writable: true,
    });
    const own = entryOf(A, 'Sample', 'GROOVY');

    const viaAccessor = splitOf(accessor);
    const viaHidden = splitOf(hidden);
    const viaOwn = splitOf(own);
    const viaPrototype = await withPollutedPrototype(
      { language: 'GROOVY' },
      () => splitOf(entryOf(A, 'Sample', NO_LANGUAGE))
    );

    for (const result of [viaAccessor, viaHidden, viaPrototype]) {
      expect(pathOf(result, '.groovy')).toEqual([]);
      expect(pathOf(result, '.js')).toHaveLength(1);
    }
    expect(pathOf(viaOwn, '.groovy')).toHaveLength(1);
    expect(Object.hasOwn(Object.prototype, 'language')).toBe(false);
  });

  it('does not throw for a script whose language cannot be looked up (a Proxy whose trap throws): the finding is the one that the same script with the language JAVASCRIPT has, and no file is written', () => {
    const trapped = (language: string) =>
      new Proxy(entryOf(A, 'Sample', language), {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'language') throw new Error('the trap threw');
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      });

    const groovy = splitOf(trapped('GROOVY'));
    const javascript = splitOf(trapped('JAVASCRIPT'));

    expect(groovy.fileSet.files).toEqual([]);
    expect(groovy.findings).toHaveLength(1);
    expect(groovy.findings).toEqual(javascript.findings);
    expect(JSON.stringify(groovy.findings)).not.toContain('the trap threw');
  });

  it('puts a script of one name in the folders of its context, with an ending that it chooses for itself: A Groovy and A JavaScript are two scripts with two text files, and no collision', () => {
    const result = splitOf(
      entryOf(A, 'Same', 'GROOVY'),
      entryOf(B, 'Same', 'JAVASCRIPT')
    );

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files.map(({ path }) => path).sort()).toEqual(
      [
        CONFIG('alpha', A),
        CONFIG('alpha', B),
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Same.groovy`,
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Same.js`,
      ].sort()
    );
  });

  it('keeps a Groovy script and a JavaScript script apart that differ in the case of their names, and reports two Groovy scripts of such names as a collision, as it does for JavaScript', () => {
    const apart = splitOf(
      entryOf(A, 'Case', 'GROOVY'),
      entryOf(B, 'case', 'JAVASCRIPT')
    );
    const together = (language: string) =>
      splitOf(entryOf(A, 'Case', language), entryOf(B, 'case', language));

    expect(apart.findings).toEqual([]);
    expect(apart.fileSet.files).toHaveLength(4);
    const groovy = together('GROOVY');
    const javascript = together('JAVASCRIPT');
    expect(groovy.findings).toHaveLength(1);
    expect(groovy.findings).toEqual(javascript.findings);
    expect(groovy.fileSet.files).toHaveLength(2);
    expect(groovy.fileSet.files.map(({ path }) => path)).toEqual([
      CONFIG('alpha', A),
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Case.groovy`,
    ]);
  });

  it.each([
    ['a name that is only dots', '..'],
    ['an empty name', ''],
    ['a name that is a device name of Windows', 'CON'],
    ['a name that is not a text', 7],
    ['a name with a slash', 'a/b'],
    ['a name with a backslash', 'a\\b'],
    ['a name with a colon', 'a:b'],
    ['a name that starts like a drive', 'C:x'],
    ['a name with a question mark', 'Who?'],
    ['a name with a lone surrogate', 'a\ud800b'],
    ['a name with a control character', 'a\u0001b'],
    ['a name with a percent sign', '100%'],
    ['a name of characters outside ASCII', 'Schlüssel Prüfung ✓'],
  ])(
    'treats %s as it does for a JavaScript script: the same finding or the same name, and only the ending differs',
    (_why, name) => {
      const js = splitOf(entryOf(A, name, 'JAVASCRIPT'));
      const groovy = splitOf(entryOf(A, name, 'GROOVY'));

      expect(groovy.findings).toEqual(js.findings);
      expect(groovy.fileSet.files.map(({ path }) => path)).toEqual(
        js.fileSet.files.map(({ path }) =>
          path.endsWith('.js') ? `${path.slice(0, -3)}.groovy` : path
        )
      );
    }
  );

  describe('the length of the name', () => {
    /** The name of the text file that a script of this name and language gets, and the oracle for it. */
    const textFileOf = (name: string, language: string) => {
      const result = splitOf(entryOf(A, name, language));
      expect(result.findings).toEqual([]);
      const { textPath } = configAndText(result);
      return textPath.slice(textPath.lastIndexOf('/') + 1);
    };
    const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

    it.each([248, 249, 250, 251, 252, 253, 300])(
      'budgets a name of %i bytes for the ending of its file: a JavaScript name is the name that it always was, and a Groovy name is cut for the seven bytes of `.groovy`',
      (length) => {
        const name = 'n'.repeat(length);

        const js = textFileOf(name, 'JAVASCRIPT');
        const groovy = textFileOf(name, 'GROOVY');

        // the oracle: what the library of today names a JavaScript text file, and the same rule for the longer ending
        expect(js).toBe(`${encodedName(name, '.js')}.js`);
        expect(groovy).toBe(`${encodedName(name, '.groovy')}.groovy`);
        expect(bytes(js)).toBeLessThanOrEqual(255);
        expect(bytes(groovy)).toBeLessThanOrEqual(255);
        if (length <= 252) expect(js).toBe(`${name}.js`);
        else expect(js).toMatch(/^n+~[0-9a-f]{8}\.js$/);
        if (length <= 248) expect(groovy).toBe(`${name}.groovy`);
        else expect(groovy).toMatch(/^n{239}~[0-9a-f]{8}\.groovy$/);
      }
    );

    it('gives a Groovy name of 249 bytes the checksum of the whole name, so that two names that start alike have their own files, and the same files in every pull', () => {
      const first = `${'n'.repeat(248)}a`;
      const second = `${'n'.repeat(248)}b`;

      const one = textFileOf(first, 'GROOVY');
      const two = textFileOf(second, 'GROOVY');

      expect(one).not.toBe(two);
      expect(textFileOf(first, 'GROOVY')).toBe(one);
      expect(bytes(one)).toBeLessThanOrEqual(255);
    });

    it('counts the bytes of a name, not its characters, for both endings', () => {
      // 124 two-byte characters are 248 bytes: they fit before `.groovy`; one more byte does not
      const fits = 'é'.repeat(124);
      const tooLong = `${fits}n`;

      expect(textFileOf(fits, 'GROOVY')).toBe(`${fits}.groovy`);
      expect(textFileOf(tooLong, 'GROOVY')).toMatch(/~[0-9a-f]{8}\.groovy$/);
      expect(textFileOf(tooLong, 'JAVASCRIPT')).toBe(`${tooLong}.js`);
    });
  });

  it('turns a text that is a list of lines into a text with a newline between the lines and at the end, and refuses what the JavaScript script refuses', () => {
    const lines = (language: string, script: unknown) =>
      splitOf(entryOf(A, 'Lines', language, { script }));

    for (const script of [
      ['def a = 1', 'a'],
      ['one'],
      [],
      // a list with a hole, and a list that holds something that is not a text
      Object.assign(new Array(3), { 0: 'a', 2: 'c' }),
      ['a', 5],
      5,
      null,
    ]) {
      const js = lines('JAVASCRIPT', script);
      const groovy = lines('GROOVY', script);

      expect(groovy.findings).toEqual(js.findings);
      expect(groovy.fileSet.files).toHaveLength(js.fileSet.files.length);
      if (js.fileSet.files.length > 0) {
        expect(configAndText(groovy).text).toBe(configAndText(js).text);
      }
    }
    expect(configAndText(lines('GROOVY', ['def a = 1', 'a'])).text).toBe(
      'def a = 1\na\n'
    );
  });
});

describe('a pull of the scripts', () => {
  const routes = (...entries: Record<string, unknown>[]) => ({
    [REALMS_ROUTE]: realmsAnswer('/', 'alpha'),
    [`GET ${amRealm('alpha')}/scripts?_queryFilter=true`]: listAnswer(
      ...entries
    ),
  });

  it('gives a Groovy script and a JavaScript script two files each, exactly the files of the split of the same list', async () => {
    const entries = [
      entryOf(A, 'Old Groovy', 'GROOVY'),
      entryOf(B, 'New Groovy', 'GROOVY', { default: true }),
      entryOf(C, 'Plain', 'JAVASCRIPT'),
    ];
    const tenant = routedTenant(routes(...entries));

    const result = await pullScriptsConfig({ state: tenant.state });

    expect(result.findings).toEqual([]);
    expect(result.fileSet.files).toEqual(splitOf(...entries).fileSet.files);
    expect(result.fileSet.files).toHaveLength(6);
    expect(
      result.fileSet.files
        .map(({ path }) => path)
        .filter((path) => path.endsWith('.groovy'))
    ).toHaveLength(2);
  });

  it.each([
    ['a number', 7],
    ['null', null],
    ['true', true],
    ['a list', ['GROOVY']],
    ['an object', { language: 'GROOVY' }],
  ])(
    'gives a script whose language in the answer is %s one `not-of-type` finding and no file, and the scripts next to it their files, by a pull of every script and by a selection of it',
    async (_why, language) => {
      const entries = [
        entryOf(A, 'Odd', language),
        entryOf(C, 'Plain', 'JAVASCRIPT'),
      ];
      const finding = {
        kind: 'not-of-type',
        id: `alpha/${A}`,
        message: 'its language is not a text',
      };

      const all = await pullScriptsConfig({
        state: routedTenant(routes(...entries)).state,
      });
      const one = await pullScriptsConfig({
        realm: 'alpha',
        select: { id: A },
        state: routedTenant(routes(...entries)).state,
      });

      expect(all.findings).toEqual([finding]);
      expect(all.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', C),
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Plain.js`,
      ]);
      expect(one.findings).toEqual([{ ...finding, name: 'Odd' }]);
      expect(one.fileSet.files).toEqual([]);
    }
  );

  it('gives a Groovy script that a selection names its files and no finding, by id, by name and by prefix', async () => {
    const entries = [
      entryOf(A, 'Matrix Groovy', 'GROOVY'),
      entryOf(C, 'Plain', 'JAVASCRIPT'),
    ];
    for (const select of [
      { id: A },
      { name: 'Matrix Groovy' },
      { prefixes: ['Matrix'] },
    ]) {
      const result = await pullScriptsConfig({
        realm: 'alpha',
        select,
        state: routedTenant(routes(...entries)).state,
      });

      expect(result.findings).toEqual([]);
      expect(result.fileSet.files.map(({ path }) => path)).toEqual([
        CONFIG('alpha', A),
        `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy`,
      ]);
    }
  });
});

describe('a pull then a push, with no change at the tenant', () => {
  /** Pull the entries, push the files to a tenant that holds the entries, and say what was written. */
  const roundTrip = async (
    entries: Record<string, unknown>[],
    held: Record<string, unknown>[] = entries
  ) => {
    const pulled = splitOf(...entries);
    const tenant = writingTenant(
      Object.fromEntries(
        held.map((entry) => [heldAt('alpha', entry._id as string), entry])
      )
    );
    const outcomes = await pushScriptsConfig({
      reader: readerOf(
        Object.fromEntries(
          pulled.fileSet.files.map(({ path, content }) => [path, content])
        )
      ),
      realm: 'alpha',
      state: tenant.state,
    });
    return { outcomes, bodies: putBodies(tenant), pulled };
  };

  it.each([
    ['JAVASCRIPT', 'JAVASCRIPT'],
    ['GROOVY', 'GROOVY'],
    ['KOTLIN, a language that the tenant does not know', 'KOTLIN'],
  ])(
    'writes nothing for a script of the language %s whose text ends with a newline',
    async (_why, language) => {
      const entries = [entryOf(A, 'Round', language)];

      const { outcomes, bodies } = await roundTrip(entries);

      expect(outcomes).toEqual([{ id: `alpha/${A}` }]);
      expect(bodies).toEqual([]);
    }
  );

  it.each(['JAVASCRIPT', 'GROOVY', 'KOTLIN'])(
    'writes a script of the language %s whose text has no newline at its end once, with the language it has and the text with the newline, and nothing the next time',
    async (language) => {
      const bare = entryOf(A, 'Bare', language, { script: encode('a = 1;') });

      const first = await roundTrip([bare]);

      expect(first.bodies).toHaveLength(1);
      expect(first.bodies[0].language).toBe(language);
      expect(decode(first.bodies[0].script as string)).toBe('a = 1;\n');
      // the tenant now holds what was sent
      const second = await roundTrip([first.bodies[0]]);
      expect(second.bodies).toEqual([]);
      expect(second.outcomes).toEqual([{ id: `alpha/${A}` }]);
    }
  );

  it('writes nothing for a tree of scripts of three languages, and one write for the script whose text changed at the tenant', async () => {
    const entries = [
      entryOf(A, 'Groovy One', 'GROOVY'),
      entryOf(B, 'Kotlin One', 'KOTLIN'),
      entryOf(C, 'Javascript One', 'JAVASCRIPT'),
    ];

    const same = await roundTrip(entries);
    const changed = await roundTrip(entries, [
      entries[0],
      { ...entries[1], script: encode('changed at the tenant\n') },
      entries[2],
    ]);

    expect(same.bodies).toEqual([]);
    expect(same.outcomes).toEqual(
      [A, B, C].map((id) => ({ id: `alpha/${id}` }))
    );
    expect(changed.bodies.map(({ _id, language }) => [_id, language])).toEqual([
      [B, 'KOTLIN'],
    ]);
  });

  it('keeps pushing a tree that was pulled before the ending was chosen by the language: a Groovy text in a `.js` file, with the language of its JSON, writes nothing for an unchanged script', async () => {
    const entry = entryOf(A, 'Old Layout', 'GROOVY');
    const files = filesOfEntity(
      'alpha',
      entry,
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Old Layout.js'
    );
    const tenant = writingTenant({ [heldAt('alpha', A)]: entry });

    const outcomes = await pushScriptsConfig({
      reader: readerOf(files),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes).toEqual([{ id: `alpha/${A}` }]);
    expect(putBodies(tenant)).toEqual([]);
  });
});

describe('a script whose language changes at the tenant between two pulls', () => {
  it('has the files of both endings after the second pull: the new configuration refers to the new text, the old text is not referred to, and a push reads the file that the configuration names', async () => {
    const before = splitOf(entryOf(A, 'Changing', 'JAVASCRIPT'));
    const after = splitOf(entryOf(A, 'Changing', 'GROOVY'));
    const asFiles = (result: ReturnType<typeof splitOf>) =>
      Object.fromEntries(
        result.fileSet.files.map(({ path, content }) => [path, content])
      );
    // the folder after the second pull: the second set over the first, as a pull that does not clean leaves it
    const folder = { ...asFiles(before), ...asFiles(after) };

    expect(configAndText(after).config.script).toEqual({
      file: 'scripts-content/AUTHENTICATION_SERVER_SIDE/Changing.groovy',
    });
    expect(
      Object.keys(folder)
        .filter((path) => !path.endsWith('.json'))
        .sort()
    ).toEqual([
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Changing.groovy`,
      `${FOLDER('alpha')}/scripts-content/AUTHENTICATION_SERVER_SIDE/Changing.js`,
    ]);
    const pushing = async (files: Record<string, string>, held: unknown) => {
      const tenant = writingTenant({ [heldAt('alpha', A)]: held });
      const outcomes = await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        state: tenant.state,
      });
      return { outcomes, bodies: putBodies(tenant) };
    };

    // the tenant holds the Groovy script: the folder after the second pull is a no-op, and the first set still says JAVASCRIPT
    const noop = await pushing(folder, entryOf(A, 'Changing', 'GROOVY'));
    const old = await pushing(
      asFiles(before),
      entryOf(A, 'Changing', 'GROOVY')
    );

    expect(noop.outcomes).toEqual([{ id: `alpha/${A}` }]);
    expect(noop.bodies).toEqual([]);
    expect(old.bodies.map(({ language }) => language)).toEqual(['JAVASCRIPT']);
  });
});

describe('the helper that gives the ending', () => {
  it('is the same for the text file of a script that the name `nameInFolder` makes a folder of', () => {
    const context = 'SOCIAL_IDP_PROFILE_TRANSFORMATION';
    const result = splitOf(
      entryOf(A, 'Profile Mapping', 'GROOVY', { context })
    );

    expect(configAndText(result).textPath).toBe(
      `${FOLDER('alpha')}/scripts-content/${nameInFolder(context)}/${encodedName('Profile Mapping', '.groovy')}.groovy`
    );
  });
});
