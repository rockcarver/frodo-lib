import { whenMockReady } from '../api/BaseApi';
import { EnvInfoInterface, getEnvInfo } from '../api/cloud/EnvInfoApi';
import { getServerVersionInfo } from '../api/ServerInfoApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { removeUserInfo } from '../utils/SensitiveDataUtils';
import { readTlsInfo } from '../utils/TlsInfoUtils';
import { getServiceAccount } from './cloud/ServiceAccountOps';
import { FrodoError } from './FrodoError';

export type Info = {
  /**
   * Get info about the platform instance
   * @returns {Promise<PlatformInfo>} a promise that resolves to a json blob with information about the instance and tokens; its `host` is the host of the connection without its user info (`https://user:password@host/am` is written as `https://host/am`)
   */
  getInfo(): Promise<PlatformInfo>;
  /**
   * Get what TLS negotiates for the connection to the host: protocol version, cipher suite and key exchange group. It
   * makes one connection with the TLS settings and the proxy of the requests of the library (and, while post-quantum
   * TLS is required, under that requirement), sends a `HEAD` request without a credential and closes it. It takes the
   * URL of a host, no login.
   * @returns {Promise<TlsInfo | null>} a promise that resolves to what was negotiated, or `null` for a host that is reached over plain HTTP
   */
  getTlsInfo(): Promise<TlsInfo | null>;
};

export default (state: State): Info => {
  return {
    /**
     * Get info about the platform instance
     * @returns {Promise<PlatformInfo>} a promise that resolves to a json blob with information about the instance and tokens; its `host` is the host of the connection without its user info (`https://user:password@host/am` is written as `https://host/am`)
     */
    getInfo(): Promise<PlatformInfo> {
      return getInfo(state);
    },
    getTlsInfo(): Promise<TlsInfo | null> {
      return getTlsInfo(state);
    },
  };
};

/** What TLS negotiated for a connection. */
export interface TlsInfo {
  /** The host and port that the connection goes to, for example `tenant.example.com:443`. */
  host: string;
  /** The TLS version, for example `TLSv1.3`. */
  protocol: string;
  /** The cipher suite by its standard name, for example `TLS_AES_256_GCM_SHA384`. */
  cipher: string;
  /**
   * The key exchange group, for example `X25519MLKEM768` (post-quantum) or `X25519`. Not there when the key exchange
   * has no group (TLS 1.2 with RSA) or when the runtime does not name it: Node.js 22 names no hybrid group.
   */
  keyExchangeGroup?: string;
}

export interface PlatformInfoInterface {
  /** The host of the connection without its user info. */
  host: string;
  authenticatedSubject: string;
  amVersion: string;
  cookieName: string;
  sessionToken: string;
  bearerToken?: string;
  deploymentType: string;
}

export type PlatformInfo = PlatformInfoInterface & Partial<EnvInfoInterface>;

async function getCloudInfo(state: State): Promise<Partial<EnvInfoInterface>> {
  const info: Partial<EnvInfoInterface> = await getEnvInfo({ state });
  delete info.message_box_html;
  delete info.message_box_title;
  delete info.message_variant;
  delete info.warning_message_html;
  if (!info.placeholder_management_migration_date)
    delete info.placeholder_management_migration_date;
  return info;
}

async function getAmVersion(state: State): Promise<string> {
  const versionObj = await getServerVersionInfo({ state });
  const amVersion = `${versionObj['version']} Build ${versionObj['revision']} (${versionObj['date']})`;
  return amVersion;
}

async function getAuthenticatedSubject(state: State): Promise<string> {
  let subjectString = `${state.getUsername()} (User)`;
  if (state.getUseBearerTokenForAmApis()) {
    const name = (
      await getServiceAccount({
        serviceAccountId: state.getServiceAccountId(),
        state,
      })
    ).name;
    subjectString = `${name} [${state.getServiceAccountId()}] (Service Account)`;
  }
  return subjectString;
}

/**
 * Get what TLS negotiates for the connection to the host, see {@link Info.getTlsInfo}
 * @param {State} state library state
 * @returns {Promise<TlsInfo | null>} what was negotiated, or `null` for a host that is reached over plain HTTP
 */
export async function getTlsInfo(state: State): Promise<TlsInfo | null> {
  try {
    // its HEAD request goes past axios, which waits for this by itself
    await whenMockReady();
    return await readTlsInfo({ state });
  } catch (error) {
    throw new FrodoError(`Error getting TLS info`, error);
  }
}

/**
 * Get info about the platform instance
 * @param {State} state library state
 * @returns {Promise<PlatformInfo>} a promise that resolves to a json blob with information about the instance and tokens; its `host` is the host of the connection without its user info (`https://user:password@host/am` is written as `https://host/am`)
 */
export async function getInfo(state: State): Promise<PlatformInfo> {
  try {
    const info: PlatformInfo = {
      host: removeUserInfo(state.getHost()),
      amVersion: await getAmVersion(state),
      authenticatedSubject: await getAuthenticatedSubject(state),
      deploymentType: state.getDeploymentType(),
      cookieName: state.getCookieName(),
      sessionToken: state.getCookieValue(),
      // only add bearerToken if we have it
      ...(state.getBearerToken() && { bearerToken: state.getBearerToken() }),
      // only add cloud env info if deployment type is cloud
      ...(state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
        (await getCloudInfo(state))),
    };
    return info;
  } catch (error) {
    throw new FrodoError(`Error getting info`, error);
  }
}
