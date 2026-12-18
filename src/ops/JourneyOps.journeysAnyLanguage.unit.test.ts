/**
 * Run tests
 *
 *        npm run test:only -- src/ops/JourneyOps.journeysAnyLanguage
 *
 * The scripts that the journeys name, when a script is of a language other than JavaScript (`pullJourneys` and `pushJourneys` in
 * `src/ops/JourneyOps.ts`, with the dependency `scripts`, which they follow by default):
 *
 * - A push of a journey whose node names a Groovy script reads the files of that script as the push of the scripts reads them,
 *   whatever the ending of the text file is, and writes the script with the language of its JSON and its text, byte for byte as
 *   the push of the scripts writes it. A journey whose script has no usable file is refused with the sentence that names the
 *   script, and nothing is written for it.
 * - A pull of a journey writes, for the scripts that the journey names, exactly the files and the findings that
 *   `splitScriptsConfig` gives for the same scripts: the scripts of the journeys are the scripts of the file set of the scripts.
 *   The text of a Groovy script is in a `.groovy` file and no script of the journeys is left out because of its language; what a
 *   pull wrote, a push reads back.
 *
 * Hermetic: made-up journeys and scripts, a tenant that is an axios adapter, a reader over memory; no tenant, no recording.
 */
import { amRealm, type RoutedTenant } from '../test/utils/AgentFamilyKit';
import {
  everythingOf,
  readerOf,
  restoreAdapter,
} from '../test/utils/FileSetTestKit';
import {
  failing,
  FAILURE,
  journeyOf,
  nodeOf,
  pullTenant,
  pushTenant,
  SUCCESS,
  uuid,
  writeLines,
  type Entity,
} from '../test/utils/JourneysKit';
import { decode, encode } from '../utils/Base64Utils';
import { pullJourneys, pushJourneys, splitJourneys } from './JourneyOps';
import { type PullResult } from './OpsTypes';
import { pushScriptsConfig, splitScriptsConfig } from './ScriptOps';

afterEach(restoreAdapter);

const JS = 'a1000000-0000-4000-8000-000000000001';
const GROOVY = 'a1000000-0000-4000-8000-000000000006';

/** The text of the made-up scripts: a tab, a Windows line break and a character outside ASCII are part of what must stay. */
const TEXTS: Record<string, string> = {
  [JS]: 'outcome = "true";\r\n\tvar a = `x`;\n',
  [GROOVY]: 'def who = "Neo"\r\n\tprintln "Schlüssel ${who}"\nwho\n',
};

/** A script as the tenant answers a read of it. */
function scriptOf(
  id: string,
  name: string,
  context: string,
  language: string
): Entity {
  return {
    _id: id,
    name,
    description: '',
    default: false,
    script: encode(TEXTS[id]),
    language,
    context,
    createdBy: 'id=neo,ou=user,dc=matrix',
    creationDate: 1700000000000,
    lastModifiedBy: 'id=neo,ou=user,dc=matrix',
    lastModifiedDate: 1700086400000,
    evaluatorVersion: '2.0',
    _rev: '1234',
  };
}

const SCRIPTS: Entity[] = [
  scriptOf(
    JS,
    'Zion Decision',
    'AUTHENTICATION_TREE_DECISION_NODE',
    'JAVASCRIPT'
  ),
  scriptOf(GROOVY, 'Matrix Groovy', 'AUTHENTICATION_SERVER_SIDE', 'GROOVY'),
];

const SCRIPT_URL = (id: string) => `${amRealm('alpha')}/scripts/${id}`;
const CONFIG = (id: string) => `realms/alpha/scripts/scripts-config/${id}.json`;

/** The number of the next node that a made-up journey has: every node of the world has a number of its own. */
let nextNode = 1;

/**
 * The export of a made-up journey whose nodes name the scripts given, one scripted decision node each, in that order.
 * @param {string} id the id of the journey
 * @param {string[]} scripts the ids of the scripts that the nodes name
 * @returns {Entity} the export
 */
function journeyWith(id: string, scripts: string[]): Entity {
  const members: [string, Entity][] = scripts.map((script) => [
    'ScriptedDecisionNode',
    { script },
  ]);
  if (members.length === 0) members.push(['DataStoreDecisionNode', {}]);
  const journey = journeyOf(id);
  journey.nodes = {};
  journey.tree.nodes = {};
  const nodeIds = members.map(() => uuid(nextNode++));
  members.forEach(([type, extra], index) => {
    const nodeId = nodeIds[index];
    journey.nodes[nodeId] = nodeOf(nodeId, type, extra);
    journey.tree.nodes[nodeId] = {
      connections: {
        true: index + 1 < members.length ? nodeIds[index + 1] : SUCCESS,
        false: FAILURE,
      },
      displayName: `Node ${index + 1}`,
      nodeType: type,
      x: index,
      y: 2,
    };
  });
  journey.tree.entryNodeId = nodeIds[0];
  return journey;
}

/** The files of a script that is not made by the writer of the scripts: its JSON with the reference given, and its text. */
function scriptTree(
  entity: Entity,
  reference: string,
  members: Record<string, unknown> = {}
): Record<string, string> {
  const { _rev: _unused, ...rest } = entity;
  return {
    [CONFIG(entity._id)]: `${JSON.stringify(
      { ...rest, ...members, script: { file: reference } },
      null,
      2
    )}\n`,
    [`realms/alpha/scripts/${reference}`]: TEXTS[entity._id],
  };
}

/** The files of the journeys of the realm alpha, and nothing of the scripts. */
function journeyFiles(
  journeys: Record<string, Entity>
): Record<string, string> {
  const { fileSet } = splitJourneys({
    journeys: { alpha: journeys },
    scripts: {},
  });
  return Object.fromEntries(
    fileSet.files.map(({ path, content }) => [path, content])
  );
}

/** The files of the JavaScript script, as the writer of the scripts writes them. */
function javaScriptFiles(): Record<string, string> {
  const { fileSet } = splitScriptsConfig({
    scripts: { alpha: [structuredClone(SCRIPTS[0])] },
  });
  return Object.fromEntries(
    fileSet.files.map(({ path, content }) => [path, content])
  );
}

/** A tenant that takes every write, and holds no script and no journey. */
function takingTenant(): RoutedTenant {
  return pushTenant(
    { alpha: [] },
    { [`GET ${SCRIPT_URL('*')}`]: failing(404) }
  );
}

/** The bodies of the requests that wrote the script with the id given. */
const scriptBodies = (tenant: RoutedTenant, id: string) =>
  tenant
    .requests()
    .filter(({ method, path }) => method === 'PUT' && path === SCRIPT_URL(id))
    .map(({ body }) => body as Record<string, unknown>);

/** The ids of the trees that a tenant was sent. */
const treesWritten = (tenant: RoutedTenant): string[] =>
  writeLines(tenant)
    .filter((line) => line.includes('/trees/'))
    .map((line) => line.slice(line.lastIndexOf('/') + 1));

describe('a push of a journey that names a Groovy script', () => {
  const GROOVY_ENDINGS: [string, string][] = [
    [
      '`.js`, the layout of an earlier pull',
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.js',
    ],
    [
      '`.groovy`',
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
    ],
    ['`.txt`', 'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.txt'],
    ['no ending', 'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy'],
  ];
  const journeys = () => ({ Login: journeyWith('Login', [GROOVY]) });

  it.each(GROOVY_ENDINGS)(
    'is pushed without an error when the text of the script is in a file that ends in %s: the journey is written, and the script with its language and its text',
    async (_why, reference) => {
      const files = {
        ...journeyFiles(journeys()),
        ...scriptTree(SCRIPTS[1], reference),
      };
      const tenant = takingTenant();

      const outcomes = await pushJourneys({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
        ['alpha/Login', undefined],
      ]);
      expect(treesWritten(tenant)).toEqual(['Login']);
      const bodies = scriptBodies(tenant, GROOVY);
      expect(bodies).toHaveLength(1);
      expect(bodies[0].language).toBe('GROOVY');
      expect(bodies[0].name).toBe('Matrix Groovy');
      expect(decode(bodies[0].script as string)).toBe(TEXTS[GROOVY]);
    }
  );

  it.each(GROOVY_ENDINGS)(
    'writes the script with the body that the push of the scripts writes for it, byte for byte, when its file ends in %s',
    async (_why, reference) => {
      const files = {
        ...journeyFiles(journeys()),
        ...scriptTree(SCRIPTS[1], reference),
      };
      const viaJourney = takingTenant();
      await pushJourneys({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'Login' },
        state: viaJourney.state,
      });
      const viaScripts = takingTenant();
      await pushScriptsConfig({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: GROOVY },
        state: viaScripts.state,
      });

      expect(scriptBodies(viaScripts, GROOVY)).toHaveLength(1);
      expect(scriptBodies(viaJourney, GROOVY)).toEqual(
        scriptBodies(viaScripts, GROOVY)
      );
    }
  );

  it('takes the language from the JSON of the script and never from the ending of its file, for a Groovy script in a `.js` file and a JavaScript script in a `.groovy` file', async () => {
    const files = {
      ...journeyFiles({ Login: journeyWith('Login', [GROOVY, JS]) }),
      ...scriptTree(
        SCRIPTS[1],
        'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.js'
      ),
      ...scriptTree(
        SCRIPTS[0],
        'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Zion Decision.groovy'
      ),
    };
    const tenant = takingTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/Login', undefined],
    ]);
    expect(
      scriptBodies(tenant, GROOVY).map(({ language }) => language)
    ).toEqual(['GROOVY']);
    expect(scriptBodies(tenant, JS).map(({ language }) => language)).toEqual([
      'JAVASCRIPT',
    ]);
  });

  it('is pushed with the scripts of both languages in the files of the scripts: each script is written once, with its own text', async () => {
    const files = {
      ...journeyFiles({ Login: journeyWith('Login', [JS, GROOVY]) }),
      ...javaScriptFiles(),
      ...scriptTree(
        SCRIPTS[1],
        'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy'
      ),
    };
    const tenant = takingTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/Login', undefined],
    ]);
    expect(scriptBodies(tenant, JS)).toHaveLength(1);
    expect(scriptBodies(tenant, GROOVY)).toHaveLength(1);
    expect(decode(scriptBodies(tenant, JS)[0].script as string)).toBe(
      TEXTS[JS]
    );
    expect(decode(scriptBodies(tenant, GROOVY)[0].script as string)).toBe(
      TEXTS[GROOVY]
    );
  });

  it('is refused with the sentence that names the script when no file of the scripts holds it, and nothing is sent', async () => {
    const tenant = takingTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(journeyFiles(journeys())),
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/Login', true],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      `The journey requires the script ${GROOVY}, but no usable file of the scripts of its realm holds it.`
    );
    expect(writeLines(tenant)).toEqual([]);
  });

  it('is refused with the same sentence when the JSON of the script is there and the file of its text is not, whatever the ending that the JSON names', async () => {
    for (const reference of [
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.js',
      'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
    ]) {
      const files = {
        ...journeyFiles(journeys()),
        ...scriptTree(SCRIPTS[1], reference),
      };
      delete files[`realms/alpha/scripts/${reference}`];
      const tenant = takingTenant();

      const outcomes = await pushJourneys({
        reader: readerOf(files),
        realm: 'alpha',
        select: { id: 'Login' },
        state: tenant.state,
      });

      expect(
        outcomes.map(({ id, error }) => [id, error !== undefined])
      ).toEqual([['alpha/Login', true]]);
      expect(everythingOf(outcomes[0].error)).toContain(
        `The journey requires the script ${GROOVY}, but no usable file of the scripts of its realm holds it.`
      );
      expect(writeLines(tenant)).toEqual([]);
    }
  });

  it('is refused as a whole when it names a script with a file and a Groovy script without one, and the journey that names only the first is pushed', async () => {
    const files = {
      ...journeyFiles({
        Both: journeyWith('Both', [JS, GROOVY]),
        Only: journeyWith('Only', [JS]),
      }),
      ...javaScriptFiles(),
    };
    const tenant = takingTenant();

    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      state: tenant.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error !== undefined])).toEqual([
      ['alpha/Both', true],
      ['alpha/Only', false],
    ]);
    expect(everythingOf(outcomes[0].error)).toContain(
      `The journey requires the script ${GROOVY}, but no usable file of the scripts of its realm holds it.`
    );
    expect(treesWritten(tenant)).toEqual(['Only']);
    expect(scriptBodies(tenant, GROOVY)).toEqual([]);
  });
});

describe('a pull of journeys that name a Groovy script and a JavaScript script', () => {
  const journeys = (): Record<string, Entity> => {
    nextNode = 1;
    return {
      Login: journeyWith('Login', [GROOVY, JS]),
      Other: journeyWith('Other', [JS]),
      Plain: journeyWith('Plain', []),
    };
  };
  const tenantOf = (): RoutedTenant =>
    pullTenant(
      { alpha: journeys() },
      Object.fromEntries(
        SCRIPTS.map((script): [string, { data: Entity }] => [
          `GET ${SCRIPT_URL(script._id)}`,
          { data: structuredClone(script) },
        ])
      )
    );
  const scriptFilesOf = (result: PullResult) =>
    result.fileSet.files
      .filter(({ path }) => path.startsWith('realms/alpha/scripts/'))
      .map(({ path, content }) => ({ path, content }));
  /** What the writer of the scripts gives for the scripts that the journeys name, in the order of their ids. */
  const splitOfNamed = (...ids: string[]) =>
    splitScriptsConfig({
      scripts: {
        alpha: SCRIPTS.filter(({ _id }) => ids.includes(_id)).map((script) =>
          structuredClone(script)
        ),
      },
    });

  it('writes, for the scripts that the journey names, the files and the findings of the writer of the scripts, byte for byte', async () => {
    const result = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenantOf().state,
    });

    const split = splitOfNamed(GROOVY, JS);
    expect(scriptFilesOf(result)).toEqual(
      split.fileSet.files.map(({ path, content }) => ({ path, content }))
    );
    expect(scriptFilesOf(result).length).toBeGreaterThanOrEqual(2);
    expect(result.findings).toEqual(split.findings);
  });

  it('does the same when the journey is named by its name, and for the journeys of the realm that are not selected', async () => {
    for (const select of [{ name: 'Login' }, undefined]) {
      const result = await pullJourneys({
        realm: 'alpha',
        ...(select ? { select } : {}),
        state: tenantOf().state,
      });

      const split = splitOfNamed(GROOVY, JS);
      expect(scriptFilesOf(result)).toEqual(
        split.fileSet.files.map(({ path, content }) => ({ path, content }))
      );
      expect(result.findings).toEqual(split.findings);
    }
  });

  it('writes for a journey that names only the Groovy script exactly what the writer of the scripts gives for it', async () => {
    nextNode = 1;
    const only = { Groovy: journeyWith('Groovy', [GROOVY]) };
    const tenant = pullTenant(
      { alpha: only },
      {
        [`GET ${SCRIPT_URL(GROOVY)}`]: { data: structuredClone(SCRIPTS[1]) },
      }
    );

    const result = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Groovy' },
      state: tenant.state,
    });

    const split = splitOfNamed(GROOVY);
    expect(scriptFilesOf(result)).toEqual(
      split.fileSet.files.map(({ path, content }) => ({ path, content }))
    );
    expect(result.findings).toEqual(split.findings);
    expect(
      result.fileSet.files.some(({ path }) =>
        path.startsWith('realms/alpha/journeys/Groovy/')
      )
    ).toBe(true);
  });

  it('owns no folder of the scripts, which hold scripts that no journey names: the folder of the journeys at most, and none for a selection', async () => {
    const selected = await pullJourneys({
      realm: 'alpha',
      select: { id: 'Login' },
      state: tenantOf().state,
    });
    const all = await pullJourneys({ realm: 'alpha', state: tenantOf().state });

    expect(selected.fileSet.ownedFolders).toEqual([]);
    expect(all.fileSet.ownedFolders).toEqual(['realms/alpha/journeys']);
    expect(scriptFilesOf(all).length).toBeGreaterThanOrEqual(2);
  });
});

describe('a pull of journeys, then a push of what it wrote', () => {
  const GROOVY_TEXT_FILE =
    'realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy';
  const world = (): Record<string, Entity> => {
    nextNode = 1;
    return {
      Login: journeyWith('Login', [GROOVY, JS]),
      Plain: journeyWith('Plain', []),
    };
  };
  const pulled = async (select?: { id: string }): Promise<PullResult> =>
    pullJourneys({
      realm: 'alpha',
      ...(select ? { select } : {}),
      state: pullTenant(
        { alpha: world() },
        Object.fromEntries(
          SCRIPTS.map((script): [string, { data: Entity }] => [
            `GET ${SCRIPT_URL(script._id)}`,
            { data: structuredClone(script) },
          ])
        )
      ).state,
    });

  it.each([
    ['a selection by id', { id: 'Login' }],
    ['no selection', undefined],
  ])(
    'writes the text of the Groovy script in a `.groovy` file, the text of the JavaScript script in a `.js` file and no finding, with %s',
    async (_why, select) => {
      const result = await pulled(select);

      const paths = result.fileSet.files.map(({ path }) => path);
      expect(paths).toContain(GROOVY_TEXT_FILE);
      expect(paths).toContain(
        'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Zion Decision.js'
      );
      expect(paths).not.toContain(
        'realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.js'
      );
      expect(
        result.fileSet.files.find(({ path }) => path === GROOVY_TEXT_FILE)
          ?.content
      ).toBe(TEXTS[GROOVY]);
      expect(
        JSON.parse(
          result.fileSet.files.find(({ path }) => path === CONFIG(GROOVY))
            ?.content as string
        )
      ).toMatchObject({
        language: 'GROOVY',
        script: {
          file: 'scripts-content/AUTHENTICATION_SERVER_SIDE/Matrix Groovy.groovy',
        },
      });
      expect(result.findings).toEqual([]);
    }
  );

  it('is pushed without an error: the journey, and the two scripts with their own language, and the same files pushed again write nothing more than the first time', async () => {
    const result = await pulled({ id: 'Login' });
    const files = Object.fromEntries(
      result.fileSet.files.map(({ path, content }) => [path, content])
    );

    const first = takingTenant();
    const outcomes = await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: first.state,
    });

    expect(outcomes.map(({ id, error }) => [id, error])).toEqual([
      ['alpha/Login', undefined],
    ]);
    expect(scriptBodies(first, GROOVY).map(({ language }) => language)).toEqual(
      ['GROOVY']
    );
    expect(scriptBodies(first, JS).map(({ language }) => language)).toEqual([
      'JAVASCRIPT',
    ]);
    expect(decode(scriptBodies(first, GROOVY)[0].script as string)).toBe(
      TEXTS[GROOVY]
    );
    const again = takingTenant();
    await pushJourneys({
      reader: readerOf(files),
      realm: 'alpha',
      select: { id: 'Login' },
      state: again.state,
    });
    expect(writeLines(again)).toEqual(writeLines(first));
  });
});
