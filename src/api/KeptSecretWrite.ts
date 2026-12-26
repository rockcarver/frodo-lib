/**
 * The last step before a request that writes an encrypted secret of an export that could not be opened (see
 * `utils/secrets/FrodoSecret.ts`): the value that the tenant has is kept, place by place, and neither an encrypted entry nor what
 * stands for one inside the process is ever sent to a tenant. The rules are in `utils/secrets/KeepStored.ts`.
 *
 * - An update reads the object first. A secret gets the stored value; one that the tenant has no value for is left out. When a
 *   value would go to another host or URL than the tenant holds, nothing is sent and the object stays as it is.
 * - A create leaves the secrets out. A new object whose script or source is encrypted is not created.
 * - A partial update drops the operations that hold a secret.
 *
 * What cannot be done safely sends nothing and is an error. Every object that is touched is told, with the places and never a
 * value; the import that it belongs to counts them (`ExportContext.ts`). It is one step for every request of the library, so
 * that no function that writes has to know about it.
 */
import {
  AxiosHeaders,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import { FrodoError } from '../ops/FrodoError';
import { State } from '../shared/State';
import { printMessage } from '../utils/Console';
import { shownInMessage } from '../utils/FileSetPathUtils';
import { encodePathName } from '../utils/RequestPathUtils';
import { unopenedOutcome } from '../utils/secrets/ExportContext';
import {
  holdsFrodoSecret,
  replaceFrodoSecrets,
  unopened,
  UNOPENED_SECRET,
} from '../utils/secrets/FrodoSecret';
import {
  holdsMask,
  keepStoredForImport,
  placeInWords,
  UNOPENED,
  type KeptForImport,
} from '../utils/secrets/KeepStored';
import { readJsonContainer, writeJsonLike } from '../utils/secrets/MaskResults';

/** The methods that write nothing. */
const READS: ReadonlySet<string> = new Set(['get', 'head', 'options']);

/** The words of a field that name no member of an object. */
const NO_MEMBER: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/** The members that hold the whole text of a script, without which an object has no use. */
const SOURCE_MEMBERS: ReadonlySet<string> = new Set(['script', 'source']);

const TELEMETRY_EXPORTER = /^(.*\/environment\/telemetry)\/([^/?]+)\/([^/?]+)$/;
const WORKFLOWS = '/iga/governance/workflow';

type Operation = { operation?: string; field?: string; value?: unknown };

/** The error for a write that is not sent. It never holds a value. */
function notSent(why: string, error: Error | null = null): FrodoError {
  const message = `Nothing was sent: the request holds a secret of an export that cannot be opened, and ${why}. Import with the key that the export was encrypted with, or write the value by hand.`;
  return error
    ? new FrodoError(message, error, 'ENCRYPTED_SECRET_NOT_KEPT')
    : new FrodoError(message, null, 'ENCRYPTED_SECRET_NOT_KEPT');
}

/** The object that a request writes, as a message shows it: the path of its address. */
function objectOf(url: string): string {
  try {
    return shownInMessage(decodeURIComponent(new URL(url).pathname));
  } catch {
    return shownInMessage(url);
  }
}

/** The object, with its name where its address says only an id, so that a person can find it. */
function namedObject(url: string, body: unknown): string {
  const name = (body as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name !== '' && !url.endsWith(`/${name}`)
    ? `${objectOf(url)} ("${shownInMessage(name)}")`
    : objectOf(url);
}

const places = (paths: (string | number)[][]): string =>
  paths.map(placeInWords).join(', ');

/** Read what the tenant holds at an address, with the headers of the write and without its conditions. */
async function get(
  request: AxiosInstance,
  config: InternalAxiosRequestConfig,
  url: string
): Promise<unknown> {
  const headers = new AxiosHeaders(config.headers);
  for (const name of ['If-Match', 'If-None-Match', 'Content-Length']) {
    headers.delete(name);
  }
  try {
    const { data } = await request.request({
      ...config,
      url,
      method: 'get',
      data: undefined,
      params: url === config.url ? config.params : undefined,
      headers,
    });
    return data;
  } catch (error) {
    if (
      (error as { response?: { status?: number } }).response?.status === 404
    ) {
      return undefined;
    }
    throw notSent(
      'the stored object could not be read to take the value from',
      error as Error
    );
  }
}

/**
 * The object as the tenant holds it, or undefined when it holds none. A telemetry exporter is read from the list of them, and
 * a workflow that is published or saved as a draft is read from that state of it.
 */
async function readStored(
  request: AxiosInstance,
  config: InternalAxiosRequestConfig,
  body: unknown
): Promise<unknown> {
  const url = String(config.url);
  const exporter = TELEMETRY_EXPORTER.exec(url);
  if (exporter) {
    const [, list, category, id] = exporter;
    const exporters = (await get(request, config, list)) as
      Record<string, { id?: string }[]> | undefined;
    return exporters?.[category]?.find(
      (held) => held.id === decodeURIComponent(id)
    );
  }
  const [address, query] = url.split('?');
  const published = address.endsWith(WORKFLOWS) && query === '_action=publish';
  const draft = address.includes(`${WORKFLOWS}/`);
  if (published || draft) {
    const id = (body as { id?: unknown }).id;
    const workflow = published
      ? typeof id === 'string'
        ? `${address}/${encodePathName(id)}`
        : undefined
      : address;
    if (workflow === undefined) {
      throw notSent('the workflow has no id to read it with');
    }
    const states = published ? ['published', 'draft'] : ['draft', 'published'];
    for (const state of states) {
      const held = await get(request, config, `${workflow}/${state}`);
      if (held !== undefined) return held;
    }
    return undefined;
  }
  return get(request, config, url);
}

/** Answer a request with what the tenant holds, and send nothing. */
function answerWith(config: InternalAxiosRequestConfig, data: unknown): void {
  config.adapter = async (sent) => ({
    data,
    status: 200,
    statusText: 'OK',
    headers: new AxiosHeaders(),
    config: sent,
    request: {},
  });
}

function warn(message: string, state: State): void {
  printMessage({ message, type: 'warn', state });
}

/** Say what an update did with the secrets of one object, and count it. */
function tell(object: string, outcome: KeptForImport, state: State): void {
  const count = unopenedOutcome();
  const left = [...outcome.left, ...outcome.hidden];
  if (count) {
    count.kept += outcome.kept.length;
    count.left += left.length;
  }
  const said = [
    outcome.kept.length > 0
      ? `kept the value of the tenant at ${places(outcome.kept)}`
      : '',
    left.length > 0
      ? `left out ${places(left)}: the tenant has no value there, or it cannot be told which of its values belongs there`
      : '',
  ]
    .filter(Boolean)
    .join('; ');
  if (said) {
    warn(
      `${object}: an encrypted secret of the export cannot be opened: ${said}.`,
      state
    );
  }
}

/** The members of an object, set or removed at the field of each operation, on a copy of it. */
function applied(stored: unknown, operations: Operation[]): unknown {
  const copy = JSON.parse(JSON.stringify(stored ?? {})) as Record<
    string,
    unknown
  >;
  for (const { operation, field, value } of operations) {
    const steps = String(field ?? '')
      .split('/')
      .filter(Boolean);
    if (steps.some((step) => NO_MEMBER.has(step))) continue;
    const last = steps.pop();
    if (last === undefined) continue;
    let holder = copy;
    for (const step of steps) {
      if (!Object.hasOwn(holder, step)) holder[step] = {};
      holder = holder[step] as Record<string, unknown>;
      if (holder === null || typeof holder !== 'object') break;
    }
    if (holder === null || typeof holder !== 'object') continue;
    if (operation === 'remove') delete holder[last];
    else holder[last] = value;
  }
  return copy;
}

/** A partial update: the operations that hold a secret are dropped, and nothing moves a secret that stays. */
async function writeOperations(
  request: AxiosInstance,
  config: InternalAxiosRequestConfig,
  operations: Operation[],
  state: State
): Promise<unknown> {
  const holds = (operation: Operation) =>
    holdsMask(operation?.value, UNOPENED) ||
    holdsMask(operation?.field, UNOPENED);
  const dropped = operations.filter(holds);
  const sent = operations.filter((operation) => !holds(operation));
  const url = String(config.url);
  const stored = await get(request, config, url);
  const written = applied(stored, [
    ...sent,
    ...dropped.map((operation) => ({ ...operation, value: UNOPENED_SECRET })),
  ]);
  const count = unopenedOutcome();
  const moved = stored && keepStoredForImport(written, stored).moved;
  if (moved) {
    if (count) count.unchanged += 1;
    warn(
      `${objectOf(url)} is left unchanged: an encrypted secret of the export cannot be opened, and the file changes where a secret of this object is sent (${placeInWords(moved)}).`,
      state
    );
    answerWith(config, stored);
    return sent;
  }
  if (count) count.kept += dropped.length;
  warn(
    `${objectOf(url)}: an encrypted secret of the export cannot be opened: left the tenant's value at ${dropped.map((operation) => `"${shownInMessage(String(operation.field))}"`).join(', ')}.`,
    state
  );
  if (sent.length === 0) answerWith(config, stored ?? {});
  return sent;
}

/** The body to send in the place of one that holds an encrypted secret that was not opened. */
async function bodyToSend(
  request: AxiosInstance,
  config: InternalAxiosRequestConfig,
  state: State
): Promise<unknown> {
  if (holdsMask(config.url, UNOPENED) || holdsMask(config.params, UNOPENED)) {
    throw notSent('it stands in the address of the request');
  }
  const isText = typeof config.data === 'string';
  const read = isText
    ? readJsonContainer(config.data as string)
    : (config.data as unknown);
  const prototype =
    read !== null && typeof read === 'object'
      ? Object.getPrototypeOf(read)
      : undefined;
  if (
    !Array.isArray(read) &&
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    throw notSent('the body of the request is not JSON');
  }
  const asSent = (body: unknown) =>
    isText ? writeJsonLike(body, config.data as string) : body;
  const body = replaceFrodoSecrets(read, unopened);
  // what is left with the member of an entry is in another shape, and no such object is written
  if (holdsFrodoSecret(body)) {
    throw notSent(
      'it holds an object with the member "$frodoSecret" that is no encrypted entry'
    );
  }
  const method = String(config.method).toLowerCase();
  if (method === 'patch' && Array.isArray(body)) {
    return asSent(await writeOperations(request, config, body, state));
  }
  if (method !== 'put' && method !== 'post') {
    throw notSent('only a write of an object can keep its value');
  }
  const url = String(config.url);
  // a POST creates, except the publication of a workflow, which also replaces the published one
  const creates =
    (method === 'post' && !url.endsWith(`${WORKFLOWS}?_action=publish`)) ||
    new AxiosHeaders(config.headers).get('If-None-Match') === '*';
  const stored = creates ? undefined : await readStored(request, config, body);
  const outcome = keepStoredForImport(body, stored);
  if (outcome.storedEntryAt) {
    throw notSent(
      `the tenant itself holds an encrypted entry of an export at ${placeInWords(outcome.storedEntryAt)}`
    );
  }
  if (stored === undefined) {
    const source = outcome.left.find((path) =>
      SOURCE_MEMBERS.has(String(path.at(-1)))
    );
    if (source) {
      throw notSent(
        `the object is new and cannot be created without ${placeInWords(source)}`
      );
    }
    const count = unopenedOutcome();
    if (count) count.left += outcome.left.length;
    warn(
      `${namedObject(url, body)}: an encrypted secret of the export cannot be opened: the object is new and is sent without ${places(outcome.left)}.`,
      state
    );
    return asSent(outcome.body);
  }
  if (outcome.moved) {
    const count = unopenedOutcome();
    if (count) count.unchanged += 1;
    warn(
      `${namedObject(url, body)} is left unchanged: an encrypted secret of the export cannot be opened, and the file changes where the tenant's value would be sent (${placeInWords(outcome.moved)}).`,
      state
    );
    answerWith(config, stored);
    return asSent(outcome.body);
  }
  tell(namedObject(url, body), outcome, state);
  return asSent(outcome.body);
}

/**
 * Whether data holds an encrypted entry of an export, or what stands for one that could not be opened.
 * @param {unknown} data the data
 * @returns {boolean} true if it does
 */
export const holdsKeptSecret = (data: unknown): boolean =>
  holdsFrodoSecret(data) || holdsMask(data, UNOPENED);

/** Whether a request holds an encrypted secret of an export anywhere. */
const holdsSecret = (config: InternalAxiosRequestConfig): boolean =>
  holdsKeptSecret(config.data) ||
  holdsMask(config.url, UNOPENED) ||
  holdsMask(config.params, UNOPENED);

/**
 * The values of the tenant in the place of the secrets that could not be opened, for an object that is deleted before it is
 * written again: they have to be taken before the delete.
 * @param {unknown} data what would be written
 * @param {unknown} stored the object as the tenant holds it, undefined when there is none
 * @param {string} object the object, as a message names it
 * @param {State} state the state, for the warnings
 * @returns {unknown} what to write, or undefined when the object is to be left as it is
 */
export function keepBeforeDelete(
  data: unknown,
  stored: unknown,
  object: string,
  state: State
): unknown {
  const body = replaceFrodoSecrets(data, unopened);
  const outcome = keepStoredForImport(body, stored);
  if (outcome.storedEntryAt) {
    throw notSent(
      `the tenant itself holds an encrypted entry of an export at ${placeInWords(outcome.storedEntryAt)}`
    );
  }
  if (outcome.moved) {
    const count = unopenedOutcome();
    if (count) count.unchanged += 1;
    warn(
      `${object} is left unchanged: an encrypted secret of the export cannot be opened, and the file changes where the tenant's value would be sent (${placeInWords(outcome.moved)}).`,
      state
    );
    return undefined;
  }
  tell(object, outcome, state);
  return outcome.body;
}

/**
 * Register the step on an instance. It reads nothing and changes nothing for a request without an encrypted secret.
 * @param {AxiosInstance} request the instance
 * @param {State} state the state, for the warnings
 */
export function attachKeptSecretWrite(
  request: AxiosInstance,
  state: State
): void {
  request.interceptors.request.use(async (config) => {
    if (READS.has(String(config.method ?? 'get').toLowerCase())) return config;
    if (!holdsSecret(config)) return config;
    config.data = await bodyToSend(request, config, state);
    return config;
  });
}
