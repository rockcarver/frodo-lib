import {
  getAuthenticationSettings as _getAuthenticationSettings,
  putAuthenticationSettings as _putAuthenticationSettings,
  type AuthenticationSettingsSkeleton,
} from '../api/AuthenticationSettingsApi';
import { State } from '../shared/State';
import { debugMessage } from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError } from './FrodoError';
import {
  objectOfAnswer,
  skipWhenNotAvailable,
  wrapFailure,
} from './internal/OperationNotAvailable';
import { type ExportMetaData } from './OpsTypes';

export type AuthenticationSettings = {
  /**
   * Read authentication settings. A realm that the deployment does not offer authentication settings in (the root realm of a PingOne Advanced Identity Cloud tenant) fails with the error code OPERATION_NOT_AVAILABLE: it does not answer null. An answer that is not an object fails as well.
   * @param {boolean} globalConfig true if global authentication settings is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AuthenticationSettingsSkeleton>} a promise that resolves an authentication settings object
   * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer authentication settings; without a code if the request fails or the answer is not an object
   */
  readAuthenticationSettings(
    globalConfig: boolean
  ): Promise<AuthenticationSettingsSkeleton>;
  /**
   * Update authentication settings
   * @param {AuthenticationSettingsSkeleton} settings authentication settings data
   * @param {boolean} globalConfig true if global authentication settings are the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AuthenticationSettingsSkeleton>} a promise that resolves an authentication settings object
   */
  updateAuthenticationSettings(
    settings: AuthenticationSettingsSkeleton,
    globalConfig: boolean
  ): Promise<AuthenticationSettingsSkeleton>;
  /**
   * Export authentication settings. A realm that the deployment does not offer authentication settings in has none to export: the export holds none (`authentication` is null), and nothing is reported.
   * @param {boolean} globalConfig true if global authentication settings is the target of the operation, false otherwise. Default: false.
   * @returns {Promise<AuthenticationSettingsExportInterface>} a promise that resolves to an AuthenticationSettingsExportInterface object
   */
  exportAuthenticationSettings(
    globalConfig: boolean
  ): Promise<AuthenticationSettingsExportInterface>;
  /**
   * Import authentication settings
   * @param {AuthenticationSettingsExportInterface} importData import data
   * @param {boolean} globalConfig true if global authentication settings are the target of the operation, false otherwise. Default: false.
   */
  importAuthenticationSettings(
    importData: AuthenticationSettingsExportInterface,
    globalConfig: boolean
  ): Promise<AuthenticationSettingsSkeleton>;
};

export default (state: State): AuthenticationSettings => {
  return {
    async readAuthenticationSettings(globalConfig = false) {
      return readAuthenticationSettings({ state, globalConfig });
    },
    async updateAuthenticationSettings(
      settings: AuthenticationSettingsSkeleton,
      globalConfig: boolean
    ) {
      return updateAuthenticationSettings({
        settings,
        globalConfig,
        state,
      });
    },
    async exportAuthenticationSettings(
      globalConfig = false
    ): Promise<AuthenticationSettingsExportInterface> {
      return exportAuthenticationSettings({ state, globalConfig });
    },
    async importAuthenticationSettings(
      importData: AuthenticationSettingsExportInterface,
      globalConfig: boolean
    ): Promise<AuthenticationSettingsSkeleton> {
      return importAuthenticationSettings({ importData, globalConfig, state });
    },
  };
};

export interface AuthenticationSettingsExportInterface {
  meta?: ExportMetaData;
  authentication: AuthenticationSettingsSkeleton;
}

/**
 * Create an empty authentication settings export template
 * @returns {AuthenticationSettingsExportInterface} an empty authentication settings export template
 */
export function createAuthenticationSettingsExportTemplate({
  state,
}: {
  state: State;
}): AuthenticationSettingsExportInterface {
  return {
    meta: getMetadata({ state }),
    authentication: {},
  } as AuthenticationSettingsExportInterface;
}

/**
 * Read authentication settings. A realm that the deployment does not offer authentication settings in answers with an error that carries the code `OPERATION_NOT_AVAILABLE`, not with null.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise} a promise that resolves to an object containing an array of authentication settingss
 * @throws {FrodoError} with the code `OPERATION_NOT_AVAILABLE` if the realm does not offer authentication settings; without a code if the request fails or the answer is not an object
 */
export async function readAuthenticationSettings({
  state,
  globalConfig = false,
}: {
  state: State;
  globalConfig: boolean;
}): Promise<AuthenticationSettingsSkeleton> {
  try {
    return objectOfAnswer<AuthenticationSettingsSkeleton>(
      await _getAuthenticationSettings({ state, globalConfig }),
      'authentication settings'
    );
  } catch (error) {
    throw wrapFailure(
      `Error reading ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

export async function updateAuthenticationSettings({
  settings,
  globalConfig = false,
  state,
}: {
  settings: AuthenticationSettingsSkeleton;
  globalConfig: boolean;
  state: State;
}): Promise<AuthenticationSettingsSkeleton> {
  try {
    debugMessage({
      message: `AuthenticationSettingsOps.updateAuthenticationSettings: start`,
      state,
    });
    const response = await _putAuthenticationSettings({
      settings,
      globalConfig,
      state,
    });
    debugMessage({
      message: `AuthenticationSettingsOps.updateAuthenticationSettings: end`,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

/**
 * Export authentication settings. A realm that the deployment does not offer authentication settings in has none to export: the export holds none (`authentication` is null), and a debug message says that the read was skipped.
 * @param {boolean} globalConfig true if global agent is the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AuthenticationSettingsExportInterface>} a promise that resolves to a AuthenticationSettingsExportInterface object
 */
export async function exportAuthenticationSettings({
  state,
  globalConfig = false,
}: {
  state: State;
  globalConfig: boolean;
}): Promise<AuthenticationSettingsExportInterface> {
  try {
    debugMessage({
      message: `AuthenticationSettingsOps.exportAuthenticationSettings: start`,
      state,
    });
    // a realm that does not offer authentication settings has none to export
    const settingsData = await skipWhenNotAvailable({
      run: () => readAuthenticationSettings({ state, globalConfig }),
      fallback: null as AuthenticationSettingsSkeleton | null,
      caller: 'AuthenticationSettingsOps.exportAuthenticationSettings',
      what: 'reading the authentication settings',
      state,
    });
    const exportData = createAuthenticationSettingsExportTemplate({ state });
    exportData.authentication = settingsData;
    debugMessage({
      message: `AuthenticationSettingsOps.exportAuthenticationSettings: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(
      `Error exporting ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}

/**
 * Import authentication settings
 * @param {AuthenticationSettingsExportInterface} importData import data
 * @param {boolean} globalConfig true if global authentication settings are the target of the operation, false otherwise. Default: false.
 * @returns {Promise<AuthenticationSettingsSkeleton>} a promise resolving to a authentication settings object
 */
export async function importAuthenticationSettings({
  importData,
  globalConfig,
  state,
}: {
  importData: AuthenticationSettingsExportInterface;
  globalConfig: boolean;
  state: State;
}): Promise<AuthenticationSettingsSkeleton> {
  let response;
  try {
    response = await updateAuthenticationSettings({
      settings: importData.authentication,
      globalConfig,
      state,
    });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} authentication settings`,
      error
    );
  }
}
