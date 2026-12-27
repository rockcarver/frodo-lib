import {
  getCookieDomains as _getCookieDomains,
  setCookieDomains as _setCookieDomains,
  CookieDomains,
} from '../../api/cloud/EnvCookieDomainsApi';
import { State } from '../../shared/State';
import {
  type FileSetReader,
  type VirtualFileSet,
} from '../../utils/FileSetUtils';
import { FrodoError } from '../FrodoError';
import {
  mergeAndWriteSingleton,
  mergeSingleton,
  splitSingleton,
  splitSingletonWithFindings,
  withoutRequest,
} from '../internal/FileSetEngine';
import {
  type ConfigTypeDescriptor,
  type PullResult,
  type PushOutcome,
} from '../OpsTypes';

export type EnvCookieDomains = {
  /**
   * Read cookie domains
   * @returns {Promise<ContentSecurityPolicy>} a promise that resolves to a CookieDomains object
   */
  readCookieDomains(): Promise<CookieDomains>;
  /**
   * Update cookie domains
   * @param {CookieDomains} domains CookieDomains object
   * @returns {Promise<CookieDomains>} a promise that resolves to a CookieDomains object.
   */
  updateCookieDomains(domains: CookieDomains): Promise<CookieDomains>;
  /**
   * Pull the cookie domains of the environment (`{ "domains": [...] }`, which the environment API of Cloud answers with) as a file set. The file set holds one file, `cookie-domains/cookie-domains.json`, and owns the folder `cookie-domains`. The pull reads the cookie domains with `readCookieDomains`, one request, as the tenant has them, and splits them. The file is the JSON of the object with the keys in order, the order of the list of domains kept and every `${` escaped, so that a push reads it as text. The object holds no `_id`, so the file holds none. The answer of the tenant is not checked: a successful answer that is not an object is split as it is. Nothing is written: the caller writes the file set where it wants it.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull, which are none for this type: it has one object
   * @throws {FrodoError} if the cookie domains cannot be read
   */
  pullCookieDomainsConfig(): Promise<PullResult>;
  /**
   * Push the cookie domains of the environment from a file set: read the file `cookie-domains/cookie-domains.json` through the reader, fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write the object with `updateCookieDomains`, one request (a PUT). The object holds no id, so none is compared: the file is sent as it is when it holds a JSON object, with the keys that it holds, and a file that holds anything else (a list, a text, `null`, text that is not JSON) is refused and nothing is sent. A `${NAME}` that the file holds escaped is sent as the text `${NAME}`. The name of the file is never read, and no other file of the reader is read or listed. The push changes the domains that the cookies of the tenant are set for. Whatever fails (a file that is not there or does not hold a JSON object, text that is not JSON, a placeholder that has no value, a refusal of the tenant) is the error of the outcome that is returned, and the push does not throw for it.
   * @param {FileSetReader} reader the reader of the file set
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome, which holds the id of the type, `cookie-domains` (the path of the file when the file could not be used), and the error, if there was one
   */
  pushCookieDomainsConfig(reader: FileSetReader): Promise<PushOutcome[]>;
};

export default (state: State): EnvCookieDomains => {
  return {
    async readCookieDomains(): Promise<CookieDomains> {
      return readCookieDomains({ state });
    },
    async updateCookieDomains(policy: CookieDomains): Promise<CookieDomains> {
      return updateCookieDomains({ domains: policy, state });
    },
    async pullCookieDomainsConfig(): Promise<PullResult> {
      return pullCookieDomainsConfig({ state });
    },
    async pushCookieDomainsConfig(
      reader: FileSetReader
    ): Promise<PushOutcome[]> {
      return pushCookieDomainsConfig({ reader, state });
    },
  };
};

/**
 * Read cookie domains
 * @returns {Promise<CookieDomains>} a promise that resolves to a CookieDomains object
 */
export async function readCookieDomains({
  state,
}: {
  state: State;
}): Promise<CookieDomains> {
  try {
    const domains = await _getCookieDomains({ state });
    return domains;
  } catch (error) {
    throw new FrodoError(`Error reading cookie domains`, error);
  }
}

/**
 * Update cookie domains
 * @param {Object} params Parameters object.
 * @param {CookieDomains} params.domains CookieDomains object
 * @param {State} params.state State object.
 * @returns {Promise<CookieDomains>} a promise that resolves to a CookieDomains object.
 */
export async function updateCookieDomains({
  domains,
  state,
}: {
  domains: CookieDomains;
  state: State;
}): Promise<CookieDomains> {
  try {
    const result = await _setCookieDomains({ domains, state });
    return result;
  } catch (error) {
    throw new FrodoError(`Error updating cookie domains`, error);
  }
}

// ── The cookie domains as a file set ────────────────────────────────────────────────────────────────────────────────
//
// The first configuration type that is not a config entity of the IDM: the cookie domains of Cloud are `{ "domains": [...] }`
// and have no `_id`, they are read and written through the API of the environment, whose scope is `fr:idc:cookie-domain:*`, and
// this module is the owner. The type has one object, in one file in the folder `cookie-domains`.

/** What the one object of the type is called in the outcome of a push: it holds no id of its own. */
const COOKIE_DOMAINS_ID = 'cookie-domains';

/** The path of the file of the cookie domains in a file set. */
const COOKIE_DOMAINS_PATH = 'cookie-domains/cookie-domains.json';

/**
 * Split the cookie domains into a file set: one file, `cookie-domains/cookie-domains.json`, and the folder `cookie-domains`
 * owned by the set. Pure: it reads no tenant and no file.
 * @param {CookieDomains} domains the cookie domains, as the tenant has them; they are not changed
 * @returns {VirtualFileSet} the file set
 */
export function splitCookieDomainsConfig(
  domains: CookieDomains
): VirtualFileSet {
  return splitSingleton({
    object: domains,
    path: COOKIE_DOMAINS_PATH,
    type: cookieDomainsConfigType,
  });
}

/**
 * Merge a file set back into the cookie domains, in the shape that an update takes. Pure but for what the reader reads: only
 * the file `cookie-domains/cookie-domains.json` is asked for. The object holds no id, so none is compared: the file is taken
 * as it is when it holds a JSON object.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<CookieDomains>} the object of the file
 * @throws {FrodoError} if the file is not there or cannot be read, a placeholder has no value, the text is not JSON, or the file does not hold a JSON object
 */
export async function mergeCookieDomainsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<CookieDomains> {
  return (await mergeSingleton({
    reader,
    path: COOKIE_DOMAINS_PATH,
    id: COOKIE_DOMAINS_ID,
    idKey: null,
    state,
  })) as CookieDomains;
}

/**
 * Pull the cookie domains: read them with `readCookieDomains`, one request, as the tenant has them, and split them. The
 * type has one object: there are no findings but what the rule for secrets says.
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set, and the findings (none but what the rule for secrets says)
 * @throws {FrodoError} if the cookie domains cannot be read
 */
export async function pullCookieDomainsConfig({
  state,
}: {
  state: State;
}): Promise<PullResult> {
  return splitSingletonWithFindings({
    id: COOKIE_DOMAINS_ID,
    object: await readCookieDomains({ state }),
    path: COOKIE_DOMAINS_PATH,
    type: cookieDomainsConfigType,
  });
}

/**
 * Push the cookie domains: merge the file `cookie-domains/cookie-domains.json` and write the object with
 * `updateCookieDomains`, one request. The push takes no result callback: the outcome says how it ended.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state
 * @returns {Promise<PushOutcome[]>} one outcome: the id of the type, or the path of the file when it could not be used, and the error
 */
export async function pushCookieDomainsConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<PushOutcome[]> {
  return mergeAndWriteSingleton({
    id: COOKIE_DOMAINS_ID,
    path: COOKIE_DOMAINS_PATH,
    merge: () => mergeCookieDomainsConfig({ reader, state }),
    write: async (domains) => {
      try {
        return await updateCookieDomains({ domains, state });
      } catch (error) {
        // the request that failed holds its headers, which hold the bearer token, and its body, which holds the domains: the
        // outcome keeps a copy of the error without them
        throw withoutRequest(error);
      }
    },
    state,
  });
}

/**
 * The cookie domains in the registry of the configuration types. The type is Cloud only: the environment API that holds the
 * cookie domains is not in ForgeOps. The order numbers are the place of the type in the Cloud list of the full pull (the 5th)
 * and in the list of static types that the full static pull and push share (the 6th), in tens.
 */
export const cookieDomainsConfigType: ConfigTypeDescriptor = {
  key: 'cookie-domains',
  scope: 'global',
  isStatic: true,
  deployments: ['cloud'],
  exportOrder: 50,
  importOrder: 60,
  pull: pullCookieDomainsConfig,
  push: pushCookieDomainsConfig,
  secrets: 'none',
};
