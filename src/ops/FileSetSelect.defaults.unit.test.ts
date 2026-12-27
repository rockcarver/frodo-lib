/**
 * Run tests
 *
 *        npm run test:only -- src/ops/FileSetSelect.defaults
 *
 * The differential of the selection of one object in a pull and a push of a file set: what the pull and the push of a type that
 * can take a selection do when none is given. With the argument left out, and with the argument given as `undefined`, they send
 * the same requests in the same order, give the same file set, the same owned folders, the same findings and the same outcomes as
 * they did before they could take a selection, and no finding has a member `name`. Each case is pinned twice: by what it says
 * in words (the requests, the paths, the kinds) and by a digest of everything that the call gave (every request with its body,
 * every file with its bytes, every finding, every outcome with the messages of its error), so that a change of one byte shows.
 *
 * This file was written before the selection was, and it passes on the code that has none; it is the proof that a call without a
 * selection did not change. The digests were taken from that code and are not to be updated to turn a run green.
 *
 * Four digests changed when the scripts of every language began to be written, and only for that reason: the three pulls that
 * hold the Groovy script of the golden entities gained its two files and lost the finding that skipped it, and the push of the
 * golden files gained the read and the write of that script. Each earlier digest is the digest of the data of today without those
 * files, or without those requests and that outcome, and with the finding in its place by id (checked with a copy of this file that
 * did that, before the digests here were replaced).
 *
 * Hermetic: made-up scripts of the sample data, a tenant that is an axios adapter, a reader over memory; no tenant, no
 * recording.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  amRealm,
  listAnswer,
  REALMS_ROUTE,
  realmsAnswer,
  routedTenant,
  type RoutedTenant,
} from '../test/utils/AgentFamilyKit';
import { goldenDifferences } from '../test/utils/FileSetGolden';
import {
  chainOf,
  esvListRoutes,
  readerOf,
  restoreAdapter,
  SCOPE_WITH_ESV_READ,
} from '../test/utils/FileSetTestKit';
import { type PullResult, type PushOutcome } from './OpsTypes';
import {
  pullScriptsConfig,
  pushScriptsConfig,
  splitScriptsConfig,
} from './ScriptOps';

afterEach(restoreAdapter);

const GOLDEN = join(
  fileURLToPath(new URL('../test/golden', import.meta.url)),
  'scripts'
);
const ENTITIES: Record<string, Record<string, unknown>[]> = JSON.parse(
  readFileSync(join(GOLDEN, 'entities.json'), 'utf8')
);
const ALPHA = ENTITIES.alpha;

const LIST = (realm: string) =>
  `GET ${amRealm(realm)}/scripts?_queryFilter=true`;
const READ = (realm: string, id: string) =>
  `GET ${amRealm(realm)}/scripts/${id}`;
const PUT = (realm: string, id: string) =>
  `PUT ${amRealm(realm)}/scripts/${id}`;
const CONFIG = (realm: string, id: string) =>
  `realms/${realm}/scripts/scripts-config/${id}.json`;

/** The files of a script as a pull writes them: its JSON, and the text of its script. */
function scriptFiles(
  realm: string,
  id: string,
  name = 'Sample',
  text = 'outcome = "true";\n'
): Record<string, string> {
  const reference = `scripts-content/AUTHENTICATION_SERVER_SIDE/${name}.js`;
  return {
    [CONFIG(realm, id)]: `${JSON.stringify(
      {
        _id: id,
        name,
        description: '',
        default: false,
        language: 'JAVASCRIPT',
        context: 'AUTHENTICATION_SERVER_SIDE',
        script: { file: reference },
      },
      null,
      2
    )}\n`,
    [`realms/${realm}/scripts/${reference}`]: text,
  };
}

/** The scripts of the golden folder as the tenant answers them for each realm. */
const goldenRoutes = () => ({
  [REALMS_ROUTE]: realmsAnswer('/', 'alpha', 'bravo'),
  [LIST('alpha')]: listAnswer(...ENTITIES.alpha),
  [LIST('bravo')]: listAnswer(...ENTITIES.bravo),
});

/** The files of the golden folder, as a reader has them. */
const goldenFiles = (): Record<string, string> =>
  Object.fromEntries(
    splitScriptsConfig({ scripts: ENTITIES }).fileSet.files.map((file) => [
      file.path,
      file.content,
    ])
  );

/** A tenant that holds nothing, and answers every write with the body that it got. */
function writingTenant(): RoutedTenant {
  return routedTenant(
    {
      ...esvListRoutes(['esv-zion-hostname', 'esv-zion-key']),
      'GET *': { status: 404, data: { code: 404, message: 'Not Found' } },
      'PUT *': ({ body }) => ({ data: body as never }),
    },
    { scope: SCOPE_WITH_ESV_READ }
  );
}

/** The digest of a value: the SHA-256 of its JSON. */
const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** What a pull gave, and what the tenant saw of it, as plain data. */
const pulled = (tenant: RoutedTenant, result: PullResult) => ({
  requests: tenant.requests(),
  files: result.fileSet.files,
  ownedFolders: result.fileSet.ownedFolders,
  findings: result.findings,
});

/** What a push gave, and what the tenant saw of it, as plain data: the messages and codes of the errors, never their stacks. */
const pushed = (tenant: RoutedTenant, outcomes: PushOutcome[]) => ({
  requests: tenant.requests(),
  outcomes: outcomes.map((outcome) => ({
    ...outcome,
    error: outcome.error
      ? chainOf(outcome.error).map((error) => ({
          message: (error as Error).message,
          code: (error as { code?: unknown }).code,
        }))
      : undefined,
  })),
});

/**
 * The argument `select` given as `undefined`. It is spread from a value that is typed as an object, so that the file compiles
 * (and runs) on code that has no such argument too.
 */
const SELECT_UNDEFINED: object = { select: undefined };

/** Whether a finding has an own member `name`. */
const hasName = (findings: PullResult['findings']): boolean =>
  findings.some((finding) => Object.hasOwn(finding, 'name'));

/** One entry of the answer for a script that the tenant lists, with the members that matter. */
const entry = (_id: unknown, name: unknown, more: object = {}) => ({
  ...ALPHA[1],
  _id,
  name,
  ...more,
});

type PullCase = {
  title: string;
  /** What the tenant answers. */
  routes: () => Record<string, never>;
  options?: { deployment?: string };
  /** The arguments of the pull besides the state. */
  arguments?: { realm?: string };
  /** The requests that the pull sends, in order. */
  seen: string[];
  /** The kinds and ids of the findings, in order. */
  findings: [string, string | undefined][];
  digest: string;
};

const PULLS: PullCase[] = [
  {
    title:
      'every realm of the golden scripts: the list of realms, then the list of each realm',
    routes: () => goldenRoutes() as never,
    seen: [REALMS_ROUTE, LIST('alpha'), LIST('bravo')],
    findings: [],
    digest: '2f242ad9a2c50842cdb56bab55b16e66adea8b715deb246735698ef13d327dd9',
  },
  {
    title: 'one realm',
    routes: () => goldenRoutes() as never,
    arguments: { realm: 'bravo' },
    seen: [LIST('bravo')],
    findings: [],
    digest: '2e0d0b735400be4d02dc4eeb9c7e8dd39c3e50207060bde0569c63af58579a2d',
  },
  {
    title: 'the root realm of a Cloud deployment, which has no scripts',
    routes: () => goldenRoutes() as never,
    arguments: { realm: '/' },
    seen: [],
    findings: [['notice', 'root']],
    digest: '47fd0d0df2dd280283d707b2bc0bd2448467202d1a34b77b1df5f32bdde0aaa2',
  },
  {
    title: 'a realm that cannot be read, and one that can',
    routes: () =>
      ({
        ...goldenRoutes(),
        [LIST('alpha')]: { status: 500, data: { message: 'boom' } },
      }) as never,
    seen: [REALMS_ROUTE, LIST('alpha'), LIST('bravo')],
    findings: [['unreadable', 'alpha']],
    digest: '8792dd40aba554953c18ac4cb4f85624b903365be9b9ad0bdfe040b2e5af4970',
  },
  {
    title: 'a list of realms that cannot be read',
    routes: () =>
      ({ [REALMS_ROUTE]: { status: 500, data: { message: 'boom' } } }) as never,
    seen: [REALMS_ROUTE],
    findings: [['unreadable', 'realms']],
    digest: '466459d4e722b0fe1498681ae39754723338a072bb2f2123844e8cd360745719',
  },
  {
    title:
      'the root realm of a deployment that is not Cloud, in the order of the realms',
    routes: () =>
      ({
        ...goldenRoutes(),
        [LIST('/')]: listAnswer(ENTITIES.bravo[0]),
      }) as never,
    options: { deployment: 'forgeops' },
    seen: [REALMS_ROUTE, LIST('/'), LIST('alpha'), LIST('bravo')],
    findings: [],
    digest: '7827d41551b83106a10c3b4e05dfa79aa6b1727056bb6a818bdbb47ee663fd3c',
  },
  {
    title:
      'entries that cannot be written: a collision, a refused id, a name that is not a text, an entry without an id',
    routes: () =>
      ({
        [LIST('alpha')]: listAnswer(
          entry('id-2', 'same'),
          entry('id-1', 'Same'),
          entry('../x', 'Other'),
          entry('id-3', 7),
          entry(undefined, 'No id'),
          { ...ALPHA[5] }
        ),
      }) as never,
    arguments: { realm: 'alpha' },
    seen: [LIST('alpha')],
    findings: [
      ['unreadable', undefined],
      ['collision', 'alpha/id-2'],
      ['refused', 'alpha/id-3'],
      ['refused', 'alpha/../x'],
    ],
    digest: '534668b06b92a15ea8e502286e078ac9ba02ec407804e4c07c2d72fc8f45a52f',
  },
];

describe('pullScriptsConfig without a selection', () => {
  it.each(PULLS)(
    'is what it was: $title',
    async ({
      routes,
      options,
      arguments: args = {},
      seen,
      findings,
      digest,
    }) => {
      const left = routedTenant(routes(), options);
      const result = await pullScriptsConfig({ ...args, state: left.state });
      const given = routedTenant(routes(), options);
      const withUndefined = await pullScriptsConfig({
        ...args,
        ...SELECT_UNDEFINED,
        state: given.state,
      });

      expect(left.seen()).toEqual(seen);
      expect(result.findings.map(({ kind, id }) => [kind, id]).sort()).toEqual(
        [...findings].sort()
      );
      expect(digestOf(pulled(left, result))).toBe(digest);
      // `select` given as `undefined` is the argument left out
      expect(given.seen()).toEqual(seen);
      expect(pulled(given, withUndefined)).toEqual(pulled(left, result));
      expect(digestOf(pulled(given, withUndefined))).toBe(digest);
      expect(hasName(result.findings)).toBe(false);
      expect(hasName(withUndefined.findings)).toBe(false);
    }
  );

  it('gives the golden folder for the golden scripts, owning the folders of every realm that was read', async () => {
    const tenant = routedTenant(goldenRoutes());

    const result = await pullScriptsConfig({ state: tenant.state });

    expect(goldenDifferences(result.fileSet, GOLDEN)).toEqual([]);
  });
});

type PushCase = {
  title: string;
  files: () => Record<string, string>;
  arguments?: { realm?: string };
  forced?: boolean;
  /** The requests that the push sends, in order, without those that ask for the ESVs. */
  seen: string[];
  /** The ids of the outcomes, in order, and whether each failed. */
  outcomes: [string, boolean][];
  digest: string;
};

/** A configuration file that holds no `_id` (a file whose text is not JSON says where its text fails, in the words of the engine that parses it, which differ between versions of Node.js). */
const NO_ID = '{ "name": "No id" }\n';

const BROKEN = scriptFiles('alpha', 'a-ok', 'Ok');
BROKEN[CONFIG('alpha', 'b-noid')] = NO_ID;
Object.assign(BROKEN, scriptFiles('alpha', 'c-twin', 'Twin'));
BROKEN[CONFIG('alpha', 'c-twin')] = BROKEN[CONFIG('alpha', 'c-twin')].replace(
  '"c-twin"',
  '"a-ok"'
);
Object.assign(BROKEN, scriptFiles('alpha', 'd-case', 'Case'));
BROKEN[CONFIG('alpha', 'd-case')] = BROKEN[CONFIG('alpha', 'd-case')].replace(
  '"d-case"',
  '"A-OK"'
);
Object.assign(BROKEN, scriptFiles('alpha', 'e-lost', 'Lost'));
delete BROKEN[
  'realms/alpha/scripts/scripts-content/AUTHENTICATION_SERVER_SIDE/Lost.js'
];

const PUSHES: PushCase[] = [
  {
    title:
      'every realm of the golden files: a read and a write for each script',
    files: goldenFiles,
    seen: [
      ...ALPHA.flatMap(({ _id }) => [
        READ('alpha', _id as string),
        PUT('alpha', _id as string),
      ]),
      ...ENTITIES.bravo.flatMap(({ _id }) => [
        READ('bravo', _id as string),
        PUT('bravo', _id as string),
      ]),
    ],
    outcomes: [
      ...ALPHA.map(({ _id }): [string, boolean] => [`alpha/${_id}`, false]),
      ...ENTITIES.bravo.map(({ _id }): [string, boolean] => [
        `bravo/${_id}`,
        false,
      ]),
    ],
    digest: '8ca79db844a56899ce965d53678c2d7aae9aae34a49cd25f6f921bf128d8bdd3',
  },
  {
    title: 'one realm',
    files: goldenFiles,
    arguments: { realm: 'bravo' },
    seen: ENTITIES.bravo.flatMap(({ _id }) => [
      READ('bravo', _id as string),
      PUT('bravo', _id as string),
    ]),
    outcomes: ENTITIES.bravo.map(({ _id }): [string, boolean] => [
      `bravo/${_id}`,
      false,
    ]),
    digest: '820417f6fb6561d3c7a60aec9b4f4a981fec6a544e2b906fd86309558851277c',
  },
  {
    title:
      'files that cannot be used: a file without an id, the same id twice, an id that differs only in case, a text file that is missing',
    files: () => BROKEN,
    arguments: { realm: 'alpha' },
    seen: [READ('alpha', 'a-ok'), PUT('alpha', 'a-ok')],
    // the outcomes are in the order of the ids, and the id of a file that cannot be used is its path
    outcomes: [
      ['alpha/a-ok', false],
      [CONFIG('alpha', 'b-noid'), true],
      [CONFIG('alpha', 'c-twin'), true],
      [CONFIG('alpha', 'd-case'), true],
      [CONFIG('alpha', 'e-lost'), true],
    ],
    digest: '647a19e8d10f48b02d3167c2fc3f002cb647b9cfc39cfdf27f4cfb841b4e691b',
  },
  {
    title: 'a realm that the file set has no folder for',
    files: () => scriptFiles('alpha', 'a'),
    arguments: { realm: 'zion' },
    seen: [],
    outcomes: [],
    digest: '64489145f89f5cffd85793af9ec0d98fc58297456e937eef99703a494fc5c68a',
  },
  {
    title: 'the update is forced: a write and no read',
    files: () => scriptFiles('alpha', 'a'),
    arguments: { realm: 'alpha' },
    forced: true,
    seen: [PUT('alpha', 'a')],
    outcomes: [['alpha/a', false]],
    digest: 'f28f5d751d16d335b229a05feed9250cef95b7f687f7dea0d0aadc1b29bef2a9',
  },
  {
    title: 'the root realm of a Cloud deployment is not visited',
    files: () => ({
      ...scriptFiles('root', 'r'),
      ...scriptFiles('alpha', 'a'),
    }),
    seen: [READ('alpha', 'a'), PUT('alpha', 'a')],
    outcomes: [['alpha/a', false]],
    digest: '2867a2e8565ae0ca4b04031a77252ea7698a300fe0abaedb76f2b2795dc4e0d0',
  },
];

describe('pushScriptsConfig without a selection', () => {
  it.each(PUSHES)(
    'is what it was: $title',
    async ({ files, arguments: args = {}, forced, seen, outcomes, digest }) => {
      const run = async (withUndefined: boolean) => {
        const tenant = writingTenant();
        if (forced) tenant.state.setForceUpdate(true);
        const result = await pushScriptsConfig({
          reader: readerOf(files()),
          ...args,
          ...(withUndefined ? SELECT_UNDEFINED : {}),
          state: tenant.state,
        });
        return { tenant, result };
      };

      const left = await run(false);
      const given = await run(true);

      const withoutEsv = (tenant: RoutedTenant) =>
        tenant.seen().filter((line) => !line.includes('/environment/'));
      expect(withoutEsv(left.tenant)).toEqual(seen);
      expect(
        left.result.map(({ id, error }) => [id, error !== undefined])
      ).toEqual(outcomes);
      expect(digestOf(pushed(left.tenant, left.result))).toBe(digest);
      // `select` given as `undefined` is the argument left out
      expect(withoutEsv(given.tenant)).toEqual(seen);
      expect(digestOf(pushed(given.tenant, given.result))).toBe(digest);
    }
  );
});
