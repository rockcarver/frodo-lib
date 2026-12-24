import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { inspect } from 'node:util';
import axios, { type AxiosRequestConfig } from 'axios';
import StateImpl, { type State } from '../../shared/State';
import {
  createMemoryFileSetReader,
  type FileSetReader,
  type VirtualFileSet,
} from '../../utils/FileSetUtils';
import { stubAdapter, type StubAnswer } from './StubAdapter';

/**
 * What the tests of a pull and a push of a configuration type share: a state with a made-up host and a bearer token, a
 * tenant that is an axios adapter which answers the requests and keeps them, readers over made-up files, the chain of errors
 * below an error, and the paths of the functions of the facade. Test-only: nothing here touches a tenant, a file or the real
 * home.
 */

/** The made-up host of the sample data. */
export const HOST = 'https://openam-matrix.example.com/am';

/** The scope that the requests of the IDM api need. */
export const IDM_SCOPE = 'fr:idm:*';

/**
 * A state of a Cloud deployment that holds a bearer token, so that a request of an api goes out without a login. The
 * token carries the scope that a request checks before it is sent, so the scope has to be the one of the api that the test
 * talks to: the IDM api needs `fr:idm:*`, the api of the Cloud environment (the cookie domains, say) needs its own.
 * @param {{ scope?: string }} options the scope of the token. Default: the scope of the IDM api
 * @returns {State} the state
 */
export function newState({
  scope = IDM_SCOPE,
}: { scope?: string } = {}): State {
  const state = StateImpl({ host: HOST });
  state.setDeploymentType('cloud');
  state.setBearerTokenMeta({
    access_token: 'sample-bearer-token',
    token_type: 'Bearer',
    scope,
    expires_in: 3600,
    expires: Date.now() + 60 * 60 * 1000,
  } as never);
  return state;
}

const originalAdapter = axios.defaults.adapter;

/** Put the adapter of axios back; a test file calls it after each test. */
export function restoreAdapter(): void {
  axios.defaults.adapter = originalAdapter;
}

/**
 * Answer the requests of the instances that are created from now on, in turn, and keep them.
 * @param {StubAnswer[]} answers the answers; the last one is repeated
 * @returns {AxiosRequestConfig[]} the requests, which fill in as they are made
 */
export function answer(...answers: StubAnswer[]): AxiosRequestConfig[] {
  const stub = stubAdapter(answers);
  axios.defaults.adapter = stub.adapter;
  return stub.requests;
}

/**
 * What the tenant saw of each request, in a form to compare: the verb, the url, every header and the body.
 * @param {AxiosRequestConfig[]} requests the requests that an adapter kept
 * @returns {{ method: string; url: string; headers: Record<string, unknown>; data: unknown }[]} what was seen
 */
export function seen(requests: AxiosRequestConfig[]) {
  return requests.map((request) => ({
    method: String(request.method).toUpperCase(),
    url: request.url as string,
    headers: (
      request.headers as unknown as { toJSON(): Record<string, unknown> }
    ).toJSON(),
    data: request.data as unknown,
  }));
}

/**
 * A reader over files made up for a test.
 * @param {Record<string, string>} files the text of each file, by path
 * @returns {FileSetReader} the reader
 */
export const readerOf = (files: Record<string, string>): FileSetReader =>
  createMemoryFileSetReader({
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
    ownedFolders: [],
  });

/**
 * A reader over files made up for a test that counts what it is asked for.
 * @param {Record<string, string>} files the text of each file, by path
 * @returns {{ reader: FileSetReader; asked: { read: string[]; listed: string[] } }} the reader and what it was asked for
 */
export function countingReader(files: Record<string, string>) {
  const inner = readerOf(files);
  const asked = { read: [] as string[], listed: [] as string[] };
  const reader: FileSetReader = {
    async listDirectory(path) {
      asked.listed.push(path);
      return inner.listDirectory(path);
    },
    async readFile(path) {
      asked.read.push(path);
      return inner.readFile(path);
    },
  };
  return { reader, asked };
}

/**
 * The errors below an error, with the error itself first.
 * @param {unknown} error the error
 * @returns {unknown[]} the error and every error nested in it
 */
export function chainOf(error: unknown): unknown[] {
  const chain: unknown[] = [error];
  for (const original of (error as { originalErrors?: unknown[] })
    .originalErrors ?? []) {
    chain.push(...chainOf(original));
  }
  return chain;
}

/**
 * Everything that a caller can see of a failure: the message and the stack of every error in it, the way it prints with
 * every field and the way it serializes. A test that must show that a text never reaches a caller looks for the text here.
 * @param {unknown} error the failure
 * @returns {string} the text of all of it
 */
export function everythingOf(error: unknown): string {
  return [
    chainOf(error)
      .map((e) => `${(e as Error).message}\n${(e as Error).stack}`)
      .join('\n'),
    inspect(error, { depth: null, showHidden: true }),
    JSON.stringify(error, Object.getOwnPropertyNames(error as object)),
  ].join('\n');
}

/**
 * Everything that a caller can reach from a value: the text of every string that sits in a property of it or of anything it
 * holds, through the properties that are not enumerable as well (`cause`, `originalErrors`, `config`, `request`, `response` of an
 * error), and the way the value prints (`util.inspect` with every field) and serializes (`JSON.stringify` with every own
 * property of the value). A test that must show that a secret (a bearer token, say) is in none of what a push gives back
 * looks for it here. A cycle is walked once, and a walk stops at a depth of 40.
 * @param {unknown} value what a caller gets: an error, an outcome, a list of outcomes
 * @returns {string} the text of all of it
 */
export function reachableTextOf(value: unknown): string {
  const texts: string[] = [];
  const seen = new Set<object>();
  const walk = (node: unknown, depth: number): void => {
    if (typeof node === 'string') {
      texts.push(node);
      return;
    }
    if (typeof node !== 'object' || node === null || depth > 40) return;
    if (seen.has(node)) return;
    seen.add(node);
    for (const name of Object.getOwnPropertyNames(node)) {
      texts.push(name);
      let child: unknown;
      try {
        child = Reflect.get(node, name);
      } catch {
        continue;
      }
      walk(child, depth + 1);
    }
  };
  walk(value, 0);
  texts.push(inspect(value, { depth: null, showHidden: true }));
  texts.push(
    JSON.stringify(value, (_key, item) =>
      item instanceof Error
        ? Object.fromEntries(
            Object.getOwnPropertyNames(item).map((name) => [
              name,
              Reflect.get(item, name),
            ])
          )
        : item
    ) ?? ''
  );
  return texts.join('\n');
}

/**
 * The value that the tests of a text that is not JSON once its placeholders are filled put behind a placeholder. It is short on
 * purpose: V8 puts a window of the text that failed into the message of its parse error, the whole text when the text is
 * short, so a value of this length shows in that message unless the error keeps it out.
 */
export const FILL_SECRET = 'zx7q-secret-4711';

/** What of the value shows in a message when the window of the parse error starts at it: its first characters. */
export const FILL_SECRET_START = FILL_SECRET.slice(0, 6);

/** The names of the placeholders that the tests of a text that is not JSON once it is filled use. */
export const FILL_NAMES = {
  token: 'PARSE_TOKEN',
  number: 'PARSE_NUMBER',
  document: 'PARSE_DOCUMENT',
} as const;

/**
 * Give the placeholders of the tests of a text that is not JSON once it is filled their values, in one of the two places a push
 * fills from: the state, or the environment of the process (the switch of the state on, a variable for each name, and the state
 * holds no value).
 * @param {State} state the state to fill
 * @param {'state' | 'environment'} mode where the values are
 * @param {Record<string, string>} values the values by name. Default: the secret, for the name of the token and for the name of the number
 * @returns {() => void} puts the environment of the process back as it was
 */
export function holdFillValues(
  state: State,
  mode: 'state' | 'environment',
  values: Record<string, string> = {
    [FILL_NAMES.token]: FILL_SECRET,
    [FILL_NAMES.number]: FILL_SECRET,
  }
): () => void {
  if (mode === 'state') {
    state.setEnvs(values);
    return () => undefined;
  }
  state.setUseProcessEnvironmentForPlaceholders(true);
  const before = Object.fromEntries(
    Object.keys(values).map((name) => [name, process.env[name]])
  );
  Object.assign(process.env, values);
  return () => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  };
}

/**
 * The texts of a file that are not JSON once the placeholders in them are filled with the secret: where the text fails is
 * in front of the value, in it, or after it, so that the window that V8 puts into a parse error shows none, a part or all of it.
 * @param {string} members the members of the object that come first, as text, each followed by a comma (none for a file that holds no `_id`)
 * @returns {{ name: string; text: string }[]} the rows
 */
export function textsThatFailAfterTheFill(
  members: string
): { name: string; text: string }[] {
  // the value of the two names is no JSON value: a file-set push refuses each of these at the fill (`notOneJsonValue`), before
  // its text is parsed, and `readJsonFile`, which puts a value in as it is, fails to parse it
  const { token, number } = FILL_NAMES;
  return [
    { name: 'a whole text that is a placeholder', text: `\${${token}}` },
    {
      name: 'a member that is a placeholder',
      text: `{${members}"z": \${${number}}}`,
    },
    {
      name: 'an element of a list that is a placeholder',
      text: `{${members}"z": [1, \${${number}}]}`,
    },
    {
      name: 'a text that fails before the placeholder',
      text: `{${members}"z" \${${token}}}`,
    },
  ];
}

/**
 * What a push of a file set says of a file with a placeholder without quotes whose value is not one JSON value.
 * @param {string} path the path of the file
 * @returns {string} the message
 */
export const notOneJsonValue = (path: string): string =>
  `The file ${path} holds a placeholder without quotes whose value is not one JSON value.`;

/**
 * The path of every function on the facade, as the capability registry writes it (`idm.config.pullKbaConfig`).
 * @param {unknown} root the facade
 * @returns {string[]} the paths
 */
export function facadePaths(root: unknown): string[] {
  const paths: string[] = [];
  const visited = new WeakSet<object>();
  const walk = (node: unknown, path: string[]): void => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    for (const [key, value] of Object.entries(node)) {
      // the state, the caches and the factory are not operations
      if (path.length === 0 && ['state', 'cache', 'factory'].includes(key)) {
        continue;
      }
      if (typeof value === 'function') paths.push([...path, key].join('.'));
      else walk(value, [...path, key]);
    }
  };
  walk(root, []);
  return paths;
}

/** A tenant that a test talks to through axios, with an adapter that answers. */
export type Tenant = {
  /** The state that the functions under test are given; its token has the scope that the tenant was made with. */
  state: State;
  /** The answers to the requests that follow, in turn; the last one is repeated. A status of 400 or more is a failure. */
  answer(...answers: StubAnswer[]): void;
  /** What the tenant has seen so far, one line for each request: the verb and the url. */
  seen(): string[];
  /** The body of each request that the tenant has seen, as it went out (`undefined` for a request without one). */
  bodies(): unknown[];
};

/**
 * A tenant whose api needs a scope: the requests go through axios, and an adapter answers them.
 * @param {{ scope?: string }} options the scope of the token of the state. Default: the scope of the IDM api
 * @returns {Tenant} the tenant
 */
export function axiosTenant({
  scope = IDM_SCOPE,
}: { scope?: string } = {}): Tenant {
  let requests: AxiosRequestConfig[] = [];
  return {
    state: newState({ scope }),
    answer: (...answers) => {
      requests = answer(...answers);
    },
    seen: () => seen(requests).map(({ method, url }) => `${method} ${url}`),
    bodies: () => seen(requests).map(({ data }) => data),
  };
}

/**
 * A text that a pull writes and a push reads back, with what a push must give: the text it started as. The table is for the
 * tests of the round trip (an entity is pulled, written to a file and pushed): a `${` is escaped in the file and has to be
 * the same text again, whether or not a complete `${NAME}` is in the text, in the line, in the file.
 * - `text`: the text of a value of the entity.
 * - `state`: values that the state holds, as `setEnv` takes them.
 * - `afterImport`: what the entity holds after the import, when that is not `text`: the import fills a `${NAME}` again for a
 *   name whose value the state holds (it always did), so a text that holds one is not given back as it was.
 */
export const ROUND_TRIP_TEXTS: {
  name: string;
  text: string;
  state?: Record<string, string>;
  afterImport?: string;
}[] = [
  { name: 'no `${`', text: 'plain text' },
  { name: 'nothing but text with a brace', text: 'braces } and { only' },
  { name: 'a `$` and a `{` that are not together', text: 'cost $ and {x}' },
  { name: 'a `$` at the end and a `{` at the start', text: 'ends with $\n{x}' },
  { name: 'a `${` that is never closed', text: 'open ${ never closed' },
  { name: 'a `${` at the end', text: 'ends with ${' },
  { name: 'a `${` and a `}` that is not behind it', text: '} before ${ open' },
  { name: 'a complete `${KEY}` that the state lacks', text: 'a ${GONE} here' },
  { name: 'an empty `${}`', text: 'empty ${} here' },
  { name: 'a `${` inside a `${`', text: 'nested ${a${B}} here' },
  { name: 'a `${BASE64:...}`', text: 'encoded ${BASE64:abc} here' },
  { name: 'text that already holds a `\\${`', text: 'path \\${x} here' },
  {
    name: 'text that holds two backslashes before `${`',
    text: 'two \\\\${x} here',
  },
  {
    name: 'text that holds a backslash and no `${`',
    text: 'back\\slash \\ end',
  },
  { name: 'both `${A}` and `\\${A}`', text: 'both ${A} and \\${A}' },
  { name: 'a `${` on every line of a text', text: 'one ${\ntwo ${x\nthree' },
  {
    name: 'a complete `${KEY}` that the state holds',
    text: 'a ${KEY} here',
    state: { KEY: 'filled-by-the-state' },
    afterImport: 'a filled-by-the-state here',
  },
];

/**
 * Every file below a folder of the machine, by its path below the folder, with its text.
 * @param {string} folder the folder
 * @param {string} prefix Optional. The path below the folder that is read (for the recursion)
 * @returns {Record<string, string>} the texts by path
 */
export function filesBelow(
  folder: string,
  prefix = ''
): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of readdirSync(join(folder, prefix))) {
    const path = prefix === '' ? name : `${prefix}/${name}`;
    if (statSync(join(folder, path)).isDirectory()) {
      Object.assign(found, filesBelow(folder, path));
    } else {
      found[path] = readFileSync(join(folder, path), 'utf8');
    }
  }
  return found;
}

/**
 * A consumer of a file set that does what a command line does with one: it removes the folders that the set owns, then writes
 * the files. For the tests that prove what a pull that owns no folder protects.
 * @param {string} root the folder that the file set is written below
 * @param {VirtualFileSet} fileSet the file set
 */
export function writeFileSet(root: string, fileSet: VirtualFileSet): void {
  for (const folder of fileSet.ownedFolders) {
    rmSync(join(root, folder), { recursive: true, force: true });
  }
  for (const { path, content } of fileSet.files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

/** The scope of a token that writes configuration and reads the ESVs, which a push asks for before it writes an object that names one. */
export const SCOPE_WITH_ESV_READ = 'fr:am:* fr:idm:* fr:idc:esv:read';

/**
 * The routes that answer the two lists of the ESV api: the variables with the ids given, and no secret.
 * @param {string[]} ids the ids of the variables that the tenant holds
 * @returns {Record<string, { data: unknown }>} the routes, for a tenant of the tests
 */
export function esvListRoutes(
  ids: string[]
): Record<string, { data: unknown }> {
  const page = (result: unknown[]) => ({
    result,
    resultCount: result.length,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  });
  return {
    'GET /environment/variables': {
      data: page(
        ids.map((id) => ({ _id: id, loaded: true, useInPlaceholders: true }))
      ),
    },
    'GET /environment/secrets': { data: page([]) },
  };
}
