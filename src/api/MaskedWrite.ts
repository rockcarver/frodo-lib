/**
 * The last step before a request that writes: a write that carries `<frodo:masked>`, the mask of a secret in a result of an
 * MCP tool, keeps the stored value of the same object, or nothing is sent. The rules are in `utils/secrets/KeepStored.ts`.
 *
 * The same object is the one at the same address: the object is read there first, and each masked value is taken from the same
 * place of what is read. A stored value is kept only at the same destination: a write that keeps one and changes or adds a
 * host, a URL or a port sends nothing. Only a `PUT` of an object that exists can keep a value. It is one step for every
 * request of the library, so that no function that writes has to know about the mask, and so that the text of the mask is
 * never stored.
 */
import {
  AxiosHeaders,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import { FrodoError } from '../ops/FrodoError';
import {
  holdsMask,
  keepStoredValues,
  placeInWords,
} from '../utils/secrets/KeepStored';
import {
  MASKED_VALUE,
  readJsonContainer,
  writeJsonLike,
} from '../utils/secrets/MaskResults';

/** The methods that write nothing. */
const READS: ReadonlySet<string> = new Set(['get', 'head', 'options']);

/** The error for a write that is not sent. It never holds a value. */
function notSent(why: string, error: Error | null = null): FrodoError {
  const message = `Nothing was sent: the request holds ${MASKED_VALUE}, which stands for a secret that was hidden, and ${why}. Send the real value, or leave it out.`;
  return error
    ? new FrodoError(message, error, 'MASKED_VALUE_NOT_KEPT')
    : new FrodoError(message, null, 'MASKED_VALUE_NOT_KEPT');
}

/** The stored object, read where the write goes, with the headers of the write and without its conditions. */
async function readStored(
  request: AxiosInstance,
  config: InternalAxiosRequestConfig
): Promise<unknown> {
  const headers = new AxiosHeaders(config.headers);
  for (const name of ['If-Match', 'If-None-Match', 'Content-Length']) {
    headers.delete(name);
  }
  try {
    const { data } = await request.request({
      ...config,
      method: 'get',
      data: undefined,
      headers,
    });
    return data;
  } catch (error) {
    if (
      (error as { response?: { status?: number } }).response?.status === 404
    ) {
      throw notSent('there is no stored object to take the value from');
    }
    throw notSent(
      'the stored object could not be read to take the value from',
      error as Error
    );
  }
}

/** The body to send in the place of one that carries the mask. */
async function bodyWithStoredValues(
  request: AxiosInstance,
  config: InternalAxiosRequestConfig
): Promise<unknown> {
  if (String(config.method).toLowerCase() !== 'put') {
    throw notSent('only an update of a stored object can keep its value');
  }
  if (holdsMask(config.url) || holdsMask(config.params)) {
    throw notSent('it stands in the address of the request');
  }
  if (new AxiosHeaders(config.headers).get('If-None-Match') === '*') {
    throw notSent(
      'the request creates an object, which has no stored value to keep'
    );
  }
  const isText = typeof config.data === 'string';
  const body = isText
    ? readJsonContainer(config.data as string)
    : (config.data as unknown);
  const prototype =
    body !== null && typeof body === 'object'
      ? Object.getPrototypeOf(body)
      : undefined;
  if (
    !Array.isArray(body) &&
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    throw notSent(
      'the body is not JSON, so no stored value can be put into its place'
    );
  }
  const result = keepStoredValues(body, await readStored(request, config));
  if ('notKept' in result) {
    const { path, why } = result.notKept;
    const reasons = {
      'no stored value': 'the stored object has no stored value there',
      'inside a longer text':
        'it stands inside a longer text there, which cannot be put together',
      'no matching entry':
        'the entry of the list there cannot be matched to one stored entry',
      'changes where it is sent':
        'the write changes where the object sends the value that it would keep',
    };
    throw notSent(`at ${placeInWords(path)} ${reasons[why]}`);
  }
  return isText
    ? writeJsonLike(result.body, config.data as string)
    : result.body;
}

/**
 * Register the step on an instance. It reads nothing and changes nothing for a request that carries no mask.
 * @param {AxiosInstance} request the instance
 */
export function attachMaskedWrite(request: AxiosInstance): void {
  request.interceptors.request.use(async (config) => {
    if (READS.has(String(config.method ?? 'get').toLowerCase())) return config;
    if (
      !holdsMask(config.data) &&
      !holdsMask(config.url) &&
      !holdsMask(config.params)
    ) {
      return config;
    }
    config.data = await bodyWithStoredValues(request, config);
    return config;
  });
}
