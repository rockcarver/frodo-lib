import { State } from '../shared/State';
import { decode, encode, isBase64Encoded } from './Base64Utils';
import {
  isSensitiveHeaderName,
  redactBody,
  REDACTED,
} from './SensitiveDataUtils';

// An AM session value, as it is or percent-encoded: a first part, then `.*`,
// then a part that starts with `AAJTSQ`, up to the closing `*`. The lookbehind
// lets a match start only at the start of a run of characters: without it every
// position of a long run is tried again, which takes minutes on a large body.
const SESSION_VALUE =
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.(?:\*|%2A)AAJTSQ(?:[A-Za-z0-9+/=_.-]|%(?!2A)[0-9A-F]{2})*(?:\*|%2A)?/gi;

export type Recording = {
  request: {
    url: string;
    headers: [{ name: string; value: string }];
    postData: { mimeType: string; text: any };
  };
  response: {
    content: { mimeType: string; text: any };
    cookies: {
      httpOnly: boolean;
      name: string;
      path: string;
      value: string;
    }[];
    headers: [{ name: string; value: string }];
    redirectURL?: string;
  };
};

export function defaultMatchRequestsBy(protocol: boolean = true) {
  return {
    method: true,
    headers: false, // do not match headers, because "Authorization" header is sent only at recording time
    body: true,
    order: false,
    url: {
      protocol,
      username: false,
      password: false,
      hostname: false, // we will record from different envs but run tests always against `frodo-dev`
      port: false,
      pathname: true,
      query: true,
      hash: true,
    },
  };
}

export function orderedMatchRequestsBy(protocol: boolean = true) {
  return {
    method: true,
    headers: false, // do not match headers, because "Authorization" header is sent only at recording time
    body: true,
    order: true, // Enable ordered matching: if same URL is recorded multiple times (e.g., 404 check → 200 after create), replay in correct sequence
    url: {
      protocol,
      username: false,
      password: false,
      hostname: false, // we will record from different envs but run tests always against `frodo-dev`
      port: false,
      pathname: true,
      query: true,
      hash: true,
    },
  };
}

export function filterRecording(
  recording: Recording,
  useDefaultHost = true,
  state?: State
) {
  // Polly passes a full HAR document to beforePersist; sanitize every entry recursively.
  if ((recording as any)?.log?.entries) {
    for (const entry of (recording as any).log.entries) {
      filterRecording(entry, useDefaultHost, state);
    }
    return;
  }

  // proxy request url - proxied requests are recorded as: http://proxy-host:proxy-port/https://host/path
  // e.g. http://127.0.0.1:3128/https://openam-frodo-dev.forgeblocks.com/environment/release
  // to keep recordings the same whether or not a proxy was used, we must remove the proxy from the url
  if (recording.request?.url) {
    recording.request.url = cleanupProxyRequestUrl(recording.request.url);
    if (useDefaultHost) {
      recording.request.url = obfuscateHostsString(
        recording.request.url,
        'openam-frodo-dev.forgeblocks.com'
      );
    }
  }

  // request headers
  if (recording.request?.headers) {
    recording.request.headers.forEach(obfuscateHeader);
    if (useDefaultHost) {
      for (const header of recording.request.headers) {
        header.value =
          header.name === 'host'
            ? 'openam-frodo-dev.forgeblocks.com'
            : obfuscateHostsString(
                header.value,
                'openam-frodo-dev.forgeblocks.com'
              );
      }
    }
  }

  // request post body: first what the curl line of a request hides (passwords,
  // also the answer to a password callback, and the other names of the shared
  // list), then what has a placeholder of its own in a recording
  if (recording.request?.postData?.text) {
    const { data, found } = redactBody(recording.request.postData.text);
    if (found) recording.request.postData.text = data;
    obfuscateData(recording.request.postData);
  }

  // response cookies
  if (recording.response?.cookies) {
    for (const cookie of recording.response.cookies) {
      cookie.value = '<cookie>';
    }
  }

  // response headers
  if (recording.response?.headers) {
    recording.response.headers.forEach(obfuscateHeader);
    if (useDefaultHost) {
      for (const header of recording.response.headers) {
        header.value =
          header.name === 'host'
            ? 'openam-frodo-dev.forgeblocks.com'
            : obfuscateHostsString(
                header.value,
                'openam-frodo-dev.forgeblocks.com'
              );
      }
    }
  }

  // response redirect url (the full url of the Location header)
  if (useDefaultHost && recording.response?.redirectURL) {
    recording.response.redirectURL = obfuscateHostsString(
      recording.response.redirectURL,
      'openam-frodo-dev.forgeblocks.com'
    );
  }

  // response body
  if (recording.response?.content?.text) {
    obfuscateData(recording.response.content);
  }

  // a session value in any other place: a header that is named like the session
  // cookie, the URL and its query, a member the rules above do not know
  obfuscateSessionValues(recording);
}

function obfuscateSessionValues(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    if (typeof value !== 'string') {
      obfuscateSessionValues(value);
      continue;
    }
    const cleaned = value.replace(SESSION_VALUE, '<token id>');
    if (cleaned !== value) node[key] = cleaned;
  }
}

function obfuscateHeader(header: { name: string; value: string }): void {
  switch (header.name.toUpperCase()) {
    // OpenAM user-auth flow sends credentials via request headers during /authenticate.
    case 'X-OPENAM-USERNAME':
      header.value = '<username>';
      break;
    case 'X-OPENAM-PASSWORD':
      header.value = '<password>';
      break;
    case 'USER-AGENT':
      header.value = '<user agent>';
      break;
    case 'X-FORGEROCK-TRANSACTIONID':
      header.value = '<transaction id>';
      break;
    case 'DATE':
      header.value = '<date>';
      break;
    case 'ETAG':
      header.value = '<etag>';
      break;
    case 'ALT-SVC':
      header.value = '<alt-svc>';
      break;
    case 'VIA':
      header.value = '<via>';
      break;
    case 'AUTHORIZATION':
      if (isBase64Encoded(header.value)) {
        header.value = encode('username:password');
      } else {
        header.value = header.value.replace(
          /Bearer .+/,
          'Bearer <bearer token>'
        );
      }
      break;
    case 'X-API-KEY':
      header.value = '<api key>';
      break;
    case 'X-API-SECRET':
      header.value = '<api secret>';
      break;
    case 'COOKIE':
      header.value = header.value.replace(/=[^;]*/g, '=<cookie>');
      break;
    case 'SET-COOKIE':
      // The first attribute should always be the cookie in this header, so only replace that attribute
      header.value = header.value.replace(/=[^;]*/, '=<cookie>');
      break;
    default:
      // any other credential header on the shared list of sensitive names (the
      // library prints and records requests by the same list) never reaches a
      // recording either
      if (isSensitiveHeaderName(header.name)) {
        header.value = REDACTED;
      }
  }
}

function obfuscateData(data: { mimeType: string; text: any }): void {
  // JSON content
  if (data.mimeType.startsWith('application/json')) {
    data.text = obfuscateJsonString(data.text);
    // XML content
  } else if (data.mimeType.startsWith('text/xml')) {
    data.text = obfuscateXmlString(data.text);
    // Form data content
  } else if (data.mimeType.startsWith('application/x-www-form-urlencoded')) {
    data.text = data.text.replace(
      /assertion=.+?&/,
      'assertion=<assertion jwt token>&'
    );
  }
}

function obfuscateJsonString(json: string): string {
  try {
    const jsonObj = JSON.parse(json, (key, value) => {
      if (key === 'access_token') return '<access token>';
      if (key === 'id_token') return '<id token>';
      if (key === 'tokenId') return '<token id>';
      // the state of an authentication flow, which refers to its session
      if (key === 'authId') return '<auth id>';
      if (key === 'accessKey') return '<access key>';
      return value;
    });
    if (jsonObj.result) {
      for (const obj of jsonObj.result) {
        // check for scripts
        if (obj.script) {
          try {
            const isEncoded = isBase64Encoded(obj.script);
            let script = isEncoded ? decode(obj.script) : obj.script;
            script = script.replace(
              /(var .*?(?:Sid|sid|Secret|secret|PhoneNumberFrom) = (?:"|'))(.*?)((?:"|'))/g,
              '$1<secret>$3'
            );
            obj.script = isEncoded ? encode(script) : script;
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
          } catch (error) {
            // ignore
          }
        }
      }
    }
    return JSON.stringify(jsonObj);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // ignore
  }
}

function obfuscateXmlString(xml: string): string {
  try {
    return xml.replace(
      /<ds:X509Certificate>.+?<\/ds:X509Certificate>/gs,
      `<ds:X509Certificate>${encode('<certificate>')}</ds:X509Certificate>`
    );
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // ignore
  }
}

export function cleanupProxyRequestUrl(url: string): string {
  const re = /https??:\/\//g;
  const results = (url || '').match(re) || [];
  const count = results.length;
  if (count <= 1) return url;
  return url.substring(url.lastIndexOf(results[1]));
}

export function obfuscateHostsString(
  str: string,
  obfuscatedHost: string
): string {
  return str.replace(/(https?:\/\/)[^/\s)\]]+/g, `$1${obfuscatedHost}`);
}
