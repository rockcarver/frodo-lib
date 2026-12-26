import { v4 as uuidv4 } from 'uuid';
import { type IdObjectSkeletonInterface } from '../api/ApiTypes';
import { getConfigEntity, putConfigEntity } from '../api/IdmConfigApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import { decode, encode, isBase64Encoded } from '../utils/Base64Utils';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { nameInFolder, sameOnAnyFileSystem } from '../utils/FileSetPathUtils';
import {
  buildFileSet,
  type FileSetReader,
  type VirtualFile,
} from '../utils/FileSetUtils';
import { getCurrentRealmName } from '../utils/ForgeRockUtils';
import { FrodoError } from './FrodoError';
import {
  assertEsvPlaceholdersInDataBeforeWrite,
  resetEsvNamesWrittenInFiles,
} from './internal/EsvPlaceholderPrecondition';
import {
  holdsFolder,
  inRealm,
  isCloudRootRealm,
  listedRealm,
  noFolderSentence,
  noFolderWords,
  notFoundInRealm,
  ownMemberOf,
  realmFolderIfName,
  realmOrderOf,
  realmsOfTree,
  realmsToVisit,
  runPerObject,
  selectionOf,
  selectionOfPull,
  selectorOrThrow,
  settleSelectionOfRealm,
  skippedOf,
  statusWords,
  subRealmRefusal,
  withoutRequest,
  type RealmOrder,
} from './internal/FileSetEngine';
import {
  isJsonObject,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectCompanion,
  type ObjectFolderRead,
  type ObjectFolderSpec,
  type ObjectReference,
} from './internal/ObjectFolderEngine';
import {
  type ConfigTypeDescriptor,
  type ExportMetaData,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';
import { getRealms } from './RealmOps';

export type ThemeSkeleton = IdObjectSkeletonInterface & {
  name: string;
  isDefault: boolean;
  linkedTrees: string[];
};

export type UiThemeRealmObject = IdObjectSkeletonInterface & {
  name: string;
  realm: Map<string, ThemeSkeleton[]>;
};

export const THEMEREALM_ID = 'ui/themerealm';

export type Theme = {
  /**
   * Create an empty theme export template
   * @returns {ThemeExportInterface} an empty theme export template
   */
  createThemeExportTemplate(): ThemeExportInterface;
  /**
   * Read all themes
   * @returns {Promise<ThemeSkeleton[]>} a promise that resolves to an array of themes
   */
  readThemes(): Promise<ThemeSkeleton[]>;
  /**
   * Read theme by id
   * @param {string} themeId theme id
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
   */
  readTheme(themeId: string, realm?: string): Promise<ThemeSkeleton>;
  /**
   * Read theme by name
   * @param {string} themeName theme name
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
   */
  readThemeByName(themeName: string, realm?: string): Promise<ThemeSkeleton>;
  /**
   * Export all themes. The response can be saved to file as is.
   * @returns {Promise<ThemeExportInterface>} Promise resolving to a ThemeExportInterface object.
   */
  exportThemes(): Promise<ThemeExportInterface>;
  /**
   * Update theme
   * @param {ThemeSkeleton} themeData theme object
   * @param {string} themeId theme id
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
   */
  createTheme(
    themeData: ThemeSkeleton,
    themeId?: string,
    realm?: string
  ): Promise<ThemeSkeleton>;
  /**
   * Update theme
   * @param {string} themeId theme id
   * @param {ThemeSkeleton} themeData theme object
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
   */
  updateTheme(
    themeId: string,
    themeData: ThemeSkeleton,
    realm?: string
  ): Promise<ThemeSkeleton>;
  /**
   * Update theme by name
   * @param {String} themeName theme name
   * @param {ThemeSkeleton} themeData theme object
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
   */
  updateThemeByName(
    themeName: string,
    themeData: ThemeSkeleton,
    realm?: string
  ): Promise<ThemeSkeleton>;
  /**
   * Update all themes
   * @param {Record<string, ThemeSkeleton>} themeMap themes of the current realm by theme id. A theme with the id of an existing theme replaces it, any other theme is added, and no existing theme is removed. When one of them is the default theme, no other theme is.
   * @returns {Promise<Map<string, ThemeSkeleton>>} a promise that resolves to a themes object
   */
  updateThemes(
    themeMap: Record<string, ThemeSkeleton>
  ): Promise<Record<string, ThemeSkeleton>>;
  /**
   * Import themes
   * @param {ThemeExportInterface} importData import data
   * @returns {Promise<ThemeSkeleton[]>} a promise resolving to an array of theme objects
   */
  importThemes(importData: ThemeExportInterface): Promise<ThemeSkeleton[]>;
  /**
   * Delete theme by id
   * @param {string} themeId theme id
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a themes object
   */
  deleteTheme(themeId: string, realm?: string): Promise<ThemeSkeleton>;
  /**
   * Delete theme by name
   * @param {string} themeName theme name
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton>} a promise that resolves to a themes object
   */
  deleteThemeByName(themeName: string, realm?: string): Promise<ThemeSkeleton>;
  /**
   * Delete all themes
   * @param {string} realm realm name
   * @returns {Promise<ThemeSkeleton[]>} a promise that resolves to an array of themes
   */
  deleteThemes(realm?: string): Promise<ThemeSkeleton[]>;
  /**
   * Pull the themes of the realms as a file set: one folder for each theme, `realms/<realm folder>/themes/<theme name>/`, which holds the JSON of the theme, `<theme name>.json`, and the pages that were taken out of it. The folder of the root realm is `root`, and the name of a theme and of a locale is the name of a file as the library writes every name of a file (a character that a path has is written as `%XX`, a name that is too long is cut and ends with a checksum). A member of a theme that holds a page (`accountFooter`, `journeyFooter`, `journeyHeader`, `journeyJustifiedContent`, `journeyFooterScriptTag`, `accountFooterScriptTag`) is taken out into a file of its own when it is not empty: a text becomes `<member>.html` and an object of texts, one for each locale, becomes `<member>/<locale>.html`, and the JSON holds `{ "file": "<path of the file below the folder of the theme>" }` where the text was. The two script tags are held as base64 by the tenant and are written decoded. The pages are written as they are (a `${` in one of them is not escaped, and a push does not fill a placeholder in one), and end with a newline. The JSON keeps the keys in order, has every `${` escaped, so that a push reads it as text, and leaves out `_rev` and the modified properties. A pull reads the list of realms first (unless one realm was asked for), then the themes of each realm in the order of the list, one request for each, as the tenant has them. What cannot be read or written is a finding and not an error, so that one realm or one theme does not stop the others: a realm that cannot be read is an `unreadable` finding with the status, and the realm leaves no file and no owned folder; a theme that holds no `_id` that is a text, or whose pages cannot be written, is an `unreadable` or `refused` finding and leaves no file (the pull never makes up an id, so that the files are the same for the same themes); two themes whose folder is one folder on a file system that ignores case are a `collision` finding for the later one. A realm that is not a name is `refused`, and no request is sent for it. A list of realms that cannot be read is one `unreadable` finding that names the list (`realms`), and nothing else is read. The root realm of a Cloud deployment has no themes: it is left out of the list of realms, and when it was asked for the answer is one `notice` finding and no request. The id of a finding is `<realm folder>/<id>`, and the realm folder for a finding about the realm. The file set owns the folder of the themes of every realm that was read without a finding that says a theme is missing. Nothing is written: the caller writes the file set where it wants it. The themes of a sub-realm are not pulled: in the theme document of the tenant the themes of a realm are under its name, which another realm can have. A sub-realm is a `notice` finding in a pull of every realm and a `refused` one when it was asked for, and no request is sent for it.
   * @param {string} realm Optional. The one realm to pull; every realm of the deployment when it is left out
   * @param {ObjectSelector} select Optional. Pull only the themes that this names: the theme with an id (`{ id }`), the theme with a name (`{ name }`) or the themes whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; every theme when it is left out. The pull sends the same requests as the pull of every theme (the list of realms when no realm was asked for, and one read of the theme configuration of each realm), splits the whole list, so that the names of the folders and the collisions are decided as they are for every theme, and keeps what is about the selected themes: their folders, and the findings about them. A finding about a theme that was selected has its `name` when the theme has one, as it has its `id`; a finding about another theme is not in the result, except a `collision` that names a selected theme as the one that has the folder name. Findings are told apart by id: an id that the answer of the tenant holds twice is one id, so a selection that names one of the themes with it keeps the findings about both, and they carry the name of the theme that the selection names. A realm that was read and holds no theme with the selected id is one `unreadable` finding, `<realm folder>/<id>`; one that holds none with the selected name is an `unreadable` finding that has the `name` and no `id`; a selection by prefix that matches nothing gives no finding. The file set owns the folder of each theme that was written and no other, so that a caller that cleans owned folders removes only what the tenant no longer has for those themes, and not the themes that were left out. A selection that is refused (not an object, none of the three, more than one, a text that is empty, a list that is empty or has a hole or an entry that is not a text that is not empty, a member that is none of the three, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) is one `refused` finding that holds neither an id nor a name, and nothing is sent. Only the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none itself is refused as one that holds none. The selection is read once and copied: nothing that the caller does to it afterwards reaches the pull, and what it does when it is read (a getter or a revoked `Proxy` that throws) is a refusal too. The findings of a realm, of the list of realms and of the root realm of a Cloud deployment are the findings of the pull of every theme.
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull: what was not put into it, and what the caller should be told
   */
  pullThemesConfig(
    realm?: string,
    select?: ObjectSelector
  ): Promise<PullResult>;
  /**
   * Push the themes of the realms from a file set: for each realm, read the folders `realms/<realm folder>/themes/<theme name>/` in the order of their names, put the text of each page that the JSON of a theme refers to (`{ "file": "<path below the folder of the theme>" }`) into the theme (the two script tags are encoded as base64 again), fill the placeholders of the JSON (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process), and write the themes of the realm with one read and one write of the theme configuration of the tenant, which holds the themes of every realm in one document: a theme with the id of a theme that the realm has replaces it, any other theme is added after the themes that the realm has, no theme is removed, and when a theme of the write is the default theme, the last one that is met (the themes that the realm has, in their order, then the added themes, in the order of the keys of an object: the order of the folder names, except that an `_id` that is a whole number comes first, in numeric order) is the only default theme of the realm. The realms are the realm that was asked for, or every realm folder of the file set: no request asks the tenant for its realms. A reference is read only when it is the one that a pull wrote (a placeholder never makes one) and names a file inside the folder of the theme. A folder that cannot be used (its JSON is missing or not JSON, it holds no `_id` that is a text, a page is missing, or another folder holds the same `_id`), and a theme that names an ESV that the tenant does not hold (the theme is refused before anything is written and the others are written), are the error of their outcome, and the push does not throw for it. The push judges the `_id` of a theme and the references of its JSON and not its `name`: a theme whose `name` is the empty text, which a pull never writes, is pushed as it is. When the write of a realm fails, every theme of the realm that was to be written has that failure as its outcome. The root realm of a Cloud deployment is never pushed. The themes of a sub-realm are not pushed: a sub-realm has an error for its outcome when it was asked for or the file set has a themes folder for it, and no request is sent for it. The functions that create, update, import and delete themes refuse a sub-realm too. The id of an outcome is `<realm folder>/<id of the theme>`, the path of the JSON when the folder could not be used, and the realm folder for a realm that failed as a whole.
   * @param {FileSetReader} reader the reader of the file set
   * @param {string} realm Optional. The one realm to push; every realm folder of the file set when it is left out
   * @param {ObjectSelector} select Optional. Push only the themes that this names: the theme whose `_id` is an id (`{ id }`), the theme with a name (`{ name }`) or the themes whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three; every theme when it is left out. The folders are read as they are for every theme up to the JSON (the placeholders are filled and the id is checked), and the theme that a folder holds, as it holds it after the placeholders are filled, is matched. The folder of a theme that was not selected is not used: it has no outcome, nothing is sent for it, the pages that its JSON refers to are not read and its ESVs are not checked. A selected theme goes through every step that it goes through when every theme is pushed, in the same order: the pages, the check of the ESVs that it names, and the write, which is one write of the theme configuration of the realm that adds or replaces the selected themes and removes none, and the others of the realm stay as they are, except that a selected theme that is the default theme makes the others of its realm not default, as it does when every theme is pushed. Of two folders with one selected id only the selected ones count, so that a folder of another theme with that id is no reason to refuse the selected one. A folder that cannot be used (its JSON is missing or not JSON, it holds no id, it refers to a page that is not there) has its error as its outcome, as it does when every theme is pushed, unless a theme that was selected was found in another folder of its realm: then its outcome is `skipped` and has no error, because the folder is not the one that was asked for. The error of a folder that holds a selected theme is always the error of its outcome. A realm in which no folder holds the theme that an id or a name selects, and no folder failed, has one outcome with an error whose id is the realm folder; a selection by prefix that matches nothing has none. A selection that is refused (not an object, none of the three, more than one, a text that is empty, a list that is empty or has a hole or an entry that is not a text that is not empty, a member that is none of the three, or a member that is not a plain value of the object itself: a getter, one that is not enumerable) throws before a folder is listed or read, with a message that holds nothing of what the caller gave. Only the members that the selection holds itself count: one that only its prototype holds is not read, so it is ignored when the selection holds one member itself, and a selection that holds none itself is refused as one that holds none. The selection is read once and copied: what it does when it is read (a getter or a revoked `Proxy` that throws) is a refusal too.
   * @param {'realm-name' | 'folder-name'} realmOrder Optional. The order in which the realms of the file set are visited when no one realm was asked for: `realm-name` is the order of the names of the realms, in which the root realm (`/`) comes first, and `folder-name` is the order of the names of the folders below `realms` (the folder of the root realm is `root`, so with the folders `alpha`, `bravo` and `root` the root realm comes last). Both are ordinal: no case is folded and no form of Unicode is changed. It changes the order of the outcomes and of the requests, and nothing else. Default: `realm-name`, the order that the push has always had. A text that is none of the two throws before a folder is listed or read
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each theme folder, realm by realm in the order given by `realmOrder` (the order of the names of the realms unless it says otherwise) and, in a realm, in the order of the folder names
   * @throws {FrodoError} if the reader cannot list the folder `realms`, the selection is refused, or `realmOrder` is none of the two orders
   */
  pushThemesConfig(
    reader: FileSetReader,
    realm?: string,
    select?: ObjectSelector,
    realmOrder?: 'realm-name' | 'folder-name'
  ): Promise<PushOutcome[]>;
};

export default (state: State): Theme => {
  return {
    createThemeExportTemplate(): ThemeExportInterface {
      return createThemeExportTemplate({ state });
    },
    async readThemes(): Promise<ThemeSkeleton[]> {
      return readThemes({ state });
    },
    async readTheme(
      themeId: string,
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton> {
      return readTheme({ themeId, realm, state });
    },
    async readThemeByName(
      themeName: string,
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton> {
      return readThemeByName({ themeName, realm, state });
    },
    async exportThemes(): Promise<ThemeExportInterface> {
      return exportThemes({ state });
    },
    async createTheme(
      themeData: ThemeSkeleton,
      themeId?: string,
      realm?: string
    ): Promise<ThemeSkeleton> {
      return createTheme({ themeId, themeData, realm, state });
    },
    async updateTheme(
      themeId: string,
      themeData: ThemeSkeleton,
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton> {
      return updateTheme({ themeId, themeData, realm, state });
    },
    async updateThemeByName(
      themeName: string,
      themeData: ThemeSkeleton,
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton> {
      return updateThemeByName({ themeName, themeData, realm, state });
    },
    async updateThemes(
      themeMap: Record<string, ThemeSkeleton>
    ): Promise<Record<string, ThemeSkeleton>> {
      return updateThemes({ themeMap, state });
    },
    async importThemes(
      importData: ThemeExportInterface
    ): Promise<ThemeSkeleton[]> {
      return importThemes({ importData, state });
    },
    async deleteTheme(
      themeId: string,
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton> {
      return deleteTheme({ themeId, realm, state });
    },
    async deleteThemeByName(
      themeName: string,
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton> {
      return deleteThemeByName({ themeName, realm, state });
    },
    async deleteThemes(
      realm: string = state.getRealm()
    ): Promise<ThemeSkeleton[]> {
      return deleteThemes({ realm, state });
    },
    async pullThemesConfig(
      realm?: string,
      select?: ObjectSelector
    ): Promise<PullResult> {
      return pullThemesConfig({ realm, select, state });
    },
    async pushThemesConfig(
      reader: FileSetReader,
      realm?: string,
      select?: ObjectSelector,
      realmOrder?: RealmOrder
    ): Promise<PushOutcome[]> {
      return pushThemesConfig({ reader, realm, select, realmOrder, state });
    },
  };
};

export interface ThemeExportInterface {
  meta?: ExportMetaData;
  theme: Record<string, ThemeSkeleton>;
}

/**
 * Create an empty theme export template
 * @returns {ThemeExportInterface} an empty theme export template
 */
export function createThemeExportTemplate({
  state,
}: {
  state: State;
}): ThemeExportInterface {
  return {
    meta: getMetadata({ state }),
    theme: {},
  } as ThemeExportInterface;
}

/**
 * The key of a realm in the theme document of the tenant: the name of the realm, which is the last name of its path (`child` for
 * `parent/child`), and `/` for the root realm. A slash is never part of a key, however the realm was written.
 * @param {string} realm the realm, as the caller or the state names it
 * @returns {string} the key
 */
function themeRealmKey(realm: string): string {
  return (
    realm
      .split('/')
      .filter((name) => name !== '')
      .pop() ?? '/'
  );
}

/**
 * Refuse to write or delete the themes of a sub-realm, or of any realm written as a path of more than one name: the key of its
 * themes would be its last name, which another realm can have, so the write or the delete could change the themes of that realm.
 * This holds on every deployment.
 * @param {string} realm the realm
 * @throws {FrodoError} for a sub-realm
 */
function refuseSubRealmThemes(realm: string): void {
  const why = subRealmRefusal(realm, 'themes');
  if (why !== undefined) throw new FrodoError(why);
}

/**
 * Get realm themes
 * @param {UiThemeRealmObject} themes object containing themes
 * @param {string} realm realm name
 * @returns {ThemeSkeleton[]} array of theme pertaining to the current realm
 */
function getRealmThemes({
  themes,
  realm,
}: {
  themes: UiThemeRealmObject;
  realm: string;
}): ThemeSkeleton[] {
  const key = themeRealmKey(realm);
  if (themes.realm && themes.realm[key]) {
    // Skip null/malformed entries in the tenant's ui/themerealm config.
    return themes.realm[key].filter((theme) => !!theme);
  }
  return [];
}

/**
 * Read all themes
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton[]>} a promise that resolves to an array of themes
 */
export async function readThemes({
  realm = null,
  state,
}: {
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton[]> {
  try {
    realm = realm ? realm : state.getRealm();
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    return getRealmThemes({ themes, realm });
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} themes`,
      error
    );
  }
}

/**
 * Read theme by id
 * @param {string} themeId theme id
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
 */
export async function readTheme({
  themeId,
  realm,
  state,
}: {
  themeId: string;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  try {
    realm = realm ? realm : state.getRealm();
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    const found = getRealmThemes({ themes, realm }).filter(
      (theme) => theme._id === themeId
    );
    if (found.length === 1) {
      return found[0];
    }
    if (found.length > 1) {
      throw new FrodoError(
        `Multiple themes with id '${themeId}' found in realm '${realm}'!`
      );
    }
    throw new FrodoError(
      `Theme with id '${themeId}' not found in realm '${realm}'!`
    );
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} theme ${themeId}`,
      error
    );
  }
}

/**
 * Read theme by name
 * @param {string} themeName theme name
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
 */
export async function readThemeByName({
  themeName,
  realm,
  state,
}: {
  themeName: string;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  try {
    realm = realm ? realm : state.getRealm();
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    const found = getRealmThemes({ themes, realm }).filter(
      (theme) => theme.name === themeName
    );
    if (found.length === 1) {
      return found[0];
    }
    if (found.length > 1) {
      throw new Error(
        `Multiple themes with the name '${themeName}' found in realm '${realm}'!`
      );
    }
    throw new Error(`Theme '${themeName}' not found in realm '${realm}'!`);
  } catch (error) {
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} theme ${themeName}`,
      error
    );
  }
}

/**
 * Export all themes. The response can be saved to file as is.
 * @returns {Promise<ThemeExportInterface>} Promise resolving to a ThemeExportInterface object.
 */
export async function exportThemes({
  state,
}: {
  state: State;
}): Promise<ThemeExportInterface> {
  let indicatorId: string;
  try {
    debugMessage({ message: `ThemeOps.exportThemes: start`, state });
    const exportData = createThemeExportTemplate({ state });
    const themes = await readThemes({ state });
    indicatorId = createProgressIndicator({
      total: themes.length,
      message: `Exporting ${getCurrentRealmName(state) + ' realm'} themes...`,
      state,
    });
    for (const theme of themes) {
      if (!theme._id) theme._id = uuidv4();
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting ${getCurrentRealmName(state) + ' realm'} theme ${theme.name}`,
        state,
      });
      exportData.theme[theme._id] = theme;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${themes.length} ${getCurrentRealmName(state) + ' realm'} themes.`,
      state,
    });
    debugMessage({ message: `ThemeOps.exportThemes: end`, state });
    return exportData;
  } catch (error) {
    stopProgressIndicator({
      id: indicatorId,
      message: `Error exporting ${getCurrentRealmName(state) + ' realm'} themes.`,
      status: 'fail',
      state,
    });
    throw new FrodoError(
      `Error reading ${getCurrentRealmName(state) + ' realm'} themes`,
      error
    );
  }
}

/**
 * Create theme
 * @param {string} themeId theme id
 * @param {ThemeSkeleton} themeData theme object
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
 */
export async function createTheme({
  themeData,
  themeId,
  realm,
  state,
}: {
  themeData: ThemeSkeleton;
  themeId?: string;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  refuseSubRealmThemes(realm ? realm : state.getRealm());
  try {
    await readTheme({ themeId, realm, state });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    try {
      const result = await updateTheme({
        themeId,
        themeData,
        realm,
        state,
      });
      return result;
    } catch (error) {
      throw new FrodoError(
        `Error creating ${getCurrentRealmName(state) + ' realm'} theme ${themeId}`,
        error
      );
    }
  }
}

/**
 * Update theme
 * @param {string} themeId theme id
 * @param {ThemeSkeleton} themeData theme object
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
 */
export async function updateTheme({
  themeId,
  themeData,
  realm,
  state,
}: {
  themeId: string;
  themeData: ThemeSkeleton;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  try {
    realm = realm ? realm : state.getRealm();
    refuseSubRealmThemes(realm);
    const data = themeData;
    data._id = themeId;
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    let isNew = true;
    const realmThemes = getRealmThemes({ themes, realm }).map((theme) => {
      if (theme._id === themeId) {
        isNew = false;
        return data;
      }
      if (data.isDefault) theme.isDefault = false;
      return theme;
    });
    if (isNew) {
      realmThemes.push(data);
    }
    themes.realm[themeRealmKey(realm)] = realmThemes;
    const found = getRealmThemes({
      themes: (await putConfigEntity({
        entityId: THEMEREALM_ID,
        entityData: themes,
        state,
      })) as UiThemeRealmObject,
      realm,
    }).filter((theme) => theme._id === themeId);
    if (found.length === 1) {
      return found[0];
    }
    if (found.length > 1) {
      throw new FrodoError(
        `Multiple themes with id '${themeId}' found in realm '${realm}'!`
      );
    }
    throw new FrodoError(
      `Theme with id '${themeId}' not saved in realm '${realm}'!`
    );
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} theme ${themeId}`,
      error
    );
  }
}

/**
 * Update theme by name
 * @param {String} themeName theme name
 * @param {ThemeSkeleton} themeData theme object
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a theme object
 */
export async function updateThemeByName({
  themeName,
  themeData,
  realm,
  state,
}: {
  themeName: string;
  themeData: ThemeSkeleton;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  try {
    realm = realm ? realm : state.getRealm();
    refuseSubRealmThemes(realm);
    const data = themeData;
    data.name = themeName;
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    let isNew = true;
    const realmThemes = getRealmThemes({ themes, realm }).map((theme) => {
      if (theme.name === themeName) {
        isNew = false;
        return data;
      }
      if (data.isDefault) theme.isDefault = false;
      return theme;
    });
    if (isNew) {
      realmThemes.push(data);
    }
    themes.realm[themeRealmKey(realm)] = realmThemes;
    const found = getRealmThemes({
      themes: (await putConfigEntity({
        entityId: THEMEREALM_ID,
        entityData: themes,
        state,
      })) as UiThemeRealmObject,
      realm,
    }).filter((theme) => theme.name === themeName);
    if (found.length === 1) {
      return found[0];
    }
    if (found.length > 1) {
      throw new FrodoError(
        `Multiple themes '${themeName}' found in realm '${realm}'!`
      );
    }
    throw new FrodoError(`Theme '${themeName}' not saved in realm '${realm}'!`);
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} theme ${themeName}`,
      error
    );
  }
}

/**
 * Update all themes
 * @param {Record<string, ThemeSkeleton>} themeMap themes of the realm by theme id. A theme with the id of an existing theme replaces it, any other theme is added, and no existing theme is removed. When one of them is the default theme, no other theme is.
 * @param {string} realm realm name (default: the current realm)
 * @returns {Promise<Map<string, ThemeSkeleton>>} a promise that resolves to a themes object
 */
export async function updateThemes({
  themeMap,
  realm = null,
  state,
}: {
  themeMap: Record<string, ThemeSkeleton>;
  realm?: string;
  state: State;
}): Promise<Record<string, ThemeSkeleton>> {
  try {
    debugMessage({ message: `ThemeApi.putThemes: start`, state });
    realm = realm ? realm : state.getRealm();
    // no themes are nothing to write, so a sub-realm that has none is no failure
    if (
      subRealmRefusal(realm, 'themes') !== undefined &&
      Object.keys(themeMap).length === 0
    ) {
      return new Map() as unknown as Record<string, ThemeSkeleton>;
    }
    refuseSubRealmThemes(realm);
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    const allThemeIDs = Object.keys(themeMap);
    const existingThemeIDs = [];
    let defaultThemeId = null;
    // update existing themes
    let realmThemes = getRealmThemes({ themes, realm }).map((theme) => {
      if (themeMap[theme._id]) {
        debugMessage({
          message: `Update theme: ${theme._id} - ${theme.name}`,
          state,
        });
        existingThemeIDs.push(theme._id);
        // remember the id of the last default theme
        if (themeMap[theme._id].isDefault) defaultThemeId = theme._id;
        return themeMap[theme._id];
      }
      return theme;
    });
    const newThemeIDs = allThemeIDs.filter(
      (id) => !existingThemeIDs.includes(id)
    );
    // add new themes
    newThemeIDs.forEach((themeId) => {
      debugMessage({
        message: `Add theme: ${themeMap[themeId]._id} - ${themeMap[themeId].name}`,
        state,
      });
      // remember the id of the last default theme
      if (themeMap[themeId].isDefault) defaultThemeId = themeId;
      realmThemes.push(themeMap[themeId]);
    });
    // if we imported a default theme, flag all the other themes as not default
    if (defaultThemeId) {
      realmThemes = realmThemes.map((theme) => {
        theme.isDefault = theme._id === defaultThemeId;
        return theme;
      });
    }
    themes.realm[themeRealmKey(realm)] = realmThemes;
    const updatedThemes: unknown = new Map(
      getRealmThemes({
        themes: (await putConfigEntity({
          entityId: THEMEREALM_ID,
          entityData: themes,
          state,
        })) as UiThemeRealmObject,
        realm,
      }).map((theme) => [theme._id, theme])
    );
    debugMessage({
      message: updatedThemes as Record<string, ThemeSkeleton>,
      state,
    });
    debugMessage({ message: `ThemeApi.putThemes: finished`, state });
    return updatedThemes as Record<string, ThemeSkeleton>;
  } catch (error) {
    throw new FrodoError(
      `Error updating ${getCurrentRealmName(state) + ' realm'} themes`,
      error
    );
  }
}

/**
 * Import themes
 * @param {ThemeExportInterface} importData import data
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton[]>} a promise resolving to an array of theme objects
 */
export async function importThemes({
  importData,
  realm = null,
  state,
}: {
  importData: ThemeExportInterface;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton[]> {
  try {
    debugMessage({ message: `ThemeOps.importThemes: start`, state });
    const map = (await updateThemes({
      themeMap: importData.theme,
      realm,
      state,
    })) as unknown as Map<string, ThemeSkeleton>;
    const response = Array.from(map.values());
    debugMessage({ message: `ThemeOps.importThemes: end`, state });
    return response;
  } catch (error) {
    throw new FrodoError(
      `Error importing ${getCurrentRealmName(state) + ' realm'} themes`,
      error
    );
  }
}

/**
 * Delete theme by id
 * @param {string} themeId theme id
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a themes object
 */
export async function deleteTheme({
  themeId,
  realm,
  state,
}: {
  themeId: string;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  try {
    realm = realm ? realm : state.getRealm();
    refuseSubRealmThemes(realm);
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    const realmThemes = getRealmThemes({ themes, realm });
    const deletedThemes: ThemeSkeleton[] = [];
    const finalThemes = realmThemes.filter((theme) => {
      if (theme._id !== themeId) {
        return true;
      }
      deletedThemes.push(theme);
      return false;
    });
    if (realmThemes.length === finalThemes.length)
      throw new FrodoError(`'${themeId}' not found in realm '${realm}'`);
    themes.realm[themeRealmKey(realm)] = finalThemes;
    const undeletedThemes = getRealmThemes({
      themes: (await putConfigEntity({
        entityId: THEMEREALM_ID,
        entityData: themes,
        state,
      })) as UiThemeRealmObject,
      realm,
    }).filter((theme) => deletedThemes.includes(theme));
    if (deletedThemes.length > 0 && undeletedThemes.length === 0) {
      return deletedThemes[0];
    }
    throw new FrodoError(
      `Theme with id '${undeletedThemes.map(
        (theme) => theme._id
      )}' not deleted from realm '${realm}'!`
    );
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} theme ${themeId}`,
      error
    );
  }
}

/**
 * Delete theme by name
 * @param {string} themeName theme name
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton>} a promise that resolves to a themes object
 */
export async function deleteThemeByName({
  themeName,
  realm,
  state,
}: {
  themeName: string;
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton> {
  try {
    realm = realm ? realm : state.getRealm();
    refuseSubRealmThemes(realm);
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    const realmThemes = getRealmThemes({ themes, realm });
    const deletedThemes: ThemeSkeleton[] = [];
    const finalThemes = realmThemes.filter((theme) => {
      if (theme.name !== themeName) {
        return true;
      }
      deletedThemes.push(theme);
      return false;
    });
    if (realmThemes.length === finalThemes.length)
      throw new FrodoError(`'${themeName}' not found in realm '${realm}'`);
    themes.realm[themeRealmKey(realm)] = finalThemes;
    const undeletedThemes = getRealmThemes({
      themes: (await putConfigEntity({
        entityId: THEMEREALM_ID,
        entityData: themes,
        state,
      })) as UiThemeRealmObject,
      realm,
    }).filter((theme) => deletedThemes.includes(theme));
    if (deletedThemes.length > 0 && undeletedThemes.length === 0) {
      return deletedThemes[0];
    }
    throw new FrodoError(
      `Theme(s) with id(s) '${undeletedThemes.map(
        (theme) => theme._id
      )}' not deleted from realm '${realm}'!`
    );
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} theme ${themeName}`,
      error
    );
  }
}

/**
 * Delete all themes
 * @param {string} realm realm name
 * @returns {Promise<ThemeSkeleton[]>} a promise that resolves to an array of themes
 */
export async function deleteThemes({
  realm,
  state,
}: {
  realm?: string;
  state: State;
}): Promise<ThemeSkeleton[]> {
  try {
    realm = realm ? realm : state.getRealm();
    refuseSubRealmThemes(realm);
    const themes = await getConfigEntity({ entityId: THEMEREALM_ID, state });
    const realmThemes = themes.realm[themeRealmKey(realm)];
    if (!realmThemes || realmThemes.length == 0)
      throw new FrodoError(`No theme configuration found for realm '${realm}'`);
    const deletedThemes: ThemeSkeleton[] = [];
    for (const theme of realmThemes) {
      deletedThemes.push(theme);
    }
    themes.realm[themeRealmKey(realm)] = [];
    await putConfigEntity({
      entityId: THEMEREALM_ID,
      entityData: themes,
      state,
    });
    return deletedThemes;
  } catch (error) {
    throw new FrodoError(
      `Error deleting ${getCurrentRealmName(state) + ' realm'} themes`,
      error
    );
  }
}

// ── The themes as a file set ────────────────────────────────────────────────────────────────────────────────────────
//
// The themes of the realms are one config entity of IDM, `ui/themerealm`, that holds the list of themes of every realm. As a file
// set a theme has a folder of its own, `realms/<realm folder>/themes/<theme name>/`, with its JSON and the pages that were taken
// out of it, so the folder for each object of `internal/ObjectFolderEngine.ts` is the engine of a realm. That engine knows one
// folder at a time and is not aware of realms, so the functions below do what the engines for the types that are visited by realm
// do (which realms are visited, a realm that fails leaves the others, the root realm of a Cloud deployment, the ids of the
// findings and of the outcomes, which name the realm) and call it once for each realm. The one thing of the push that differs: the
// themes of a realm are written with one write for all of them, `updateThemes`, because the tenant holds them in one document.

/**
 * The themes in the registry of the configuration types. A type of the realms, static, offered by Cloud and ForgeOps (the
 * themes live in the configuration of IDM). The order numbers are the place of the type in the Cloud list of the full pull (the
 * 29th) and in the list of static types that the full static pull and push share (the 22nd), in tens.
 */
export const themesConfigType: ConfigTypeDescriptor = {
  key: 'themes',
  scope: 'realm',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 290,
  importOrder: 220,
  pull: pullThemesConfig,
  push: pushThemesConfig,
  secrets: 'pending',
};

/**
 * The members of a theme that hold a page, and whether the tenant keeps the page as base64: the two script tags are encoded in the
 * tenant and are decoded in the file.
 */
const THEME_PAGE_MEMBERS = [
  { name: 'accountFooter', encoded: false },
  { name: 'journeyFooter', encoded: false },
  { name: 'journeyHeader', encoded: false },
  { name: 'journeyJustifiedContent', encoded: false },
  { name: 'journeyFooterScriptTag', encoded: true },
  { name: 'accountFooterScriptTag', encoded: true },
] as const;

/**
 * Why a locale that is named `__proto__` is refused. The writer of the JSON files of a file set copies an object key by key, and
 * a key `__proto__` is not copied (an assignment to it sets the prototype of the copy), so the page of such a locale would be
 * written to a file that no reference of the JSON names.
 */
const LOCALE_PROTO = 'a locale is named __proto__, which cannot be written';

/** The text of a page as the file holds it: the two script tags are decoded, as they were for the command line. */
const pageInFile = (text: string, encoded: boolean): string =>
  encoded && isBase64Encoded(text) ? decode(text) : text;

/** The text of a page as the tenant holds it: the two script tags are encoded. */
const pageInTenant = (text: string, encoded: boolean): string =>
  encoded ? encode(text) : text;

/**
 * The name that a file has for a locale: the name of a file, with the ending `.html` counted when a name that is too long is cut.
 * @param {string} locale the locale as the theme has it
 * @returns {string} the name, without the ending
 * @throws {ObjectFolderRefusal} if the locale is named `__proto__` or is not a name that a file can have
 */
function localeFileName(locale: string): string {
  if (locale === '__proto__') throw new ObjectFolderRefusal(LOCALE_PROTO);
  try {
    return nameInFolder(locale, '.html');
  } catch {
    throw new ObjectFolderRefusal(
      'a locale is not a name that a file can have'
    );
  }
}

/**
 * What the engine for a folder for each object is told about the themes of one realm.
 * @param {string} realmFolder the folder of the realm below `realms`
 * @returns {ObjectFolderSpec} the spec: where the themes are, which pages are taken out of a theme, and which references a push reads
 */
function themesSpecOf(realmFolder: string): ObjectFolderSpec {
  return {
    folder: `realms/${realmFolder}/themes`,
    // the id of a theme is never put into the path of a request: it is a member of the document that is written
    idPrefix: null,
    type: themesConfigType,
    realm: realmFolder,
    keepRev: false,
    // a folder without its JSON is a theme that cannot be pushed
    missingFileFails: true,
    planOf: (entry) => {
      const name = entry.name;
      if (typeof name !== 'string') {
        throw new ObjectFolderRefusal('it has no name that is a text');
      }
      const object: Record<string, unknown> = { ...entry };
      const companions: ObjectCompanion[] = [];
      for (const { name: member, encoded } of THEME_PAGE_MEMBERS) {
        const value = entry[member];
        // an empty page is not taken out: there is no text to edit
        if (!value) continue;
        if (typeof value === 'string') {
          const file = `${member}.html`;
          companions.push({ name: file, text: pageInFile(value, encoded) });
          object[member] = { file };
        } else if (isJsonObject(value)) {
          const references: Record<string, unknown> = {};
          for (const [locale, text] of Object.entries(value)) {
            if (typeof text !== 'string') {
              throw new ObjectFolderRefusal(
                `a page of the ${member} is not a text`
              );
            }
            const file = `${member}/${localeFileName(locale)}.html`;
            companions.push({ name: file, text: pageInFile(text, encoded) });
            references[locale] = { file };
          }
          object[member] = references;
        } else {
          throw new ObjectFolderRefusal(
            `its ${member} is neither a text nor an object of texts`
          );
        }
      }
      // the files of the pages are named by the member and the locale, so the JSON is the file that has the longest name
      return {
        name,
        suffix: '.json',
        extract: () => ({ object, companions }),
      };
    },
    referencesOf: (object) => {
      const references: ObjectReference[] = [];
      for (const { name: member, encoded } of THEME_PAGE_MEMBERS) {
        const value = object[member];
        // a text (or nothing) is not a reference: it is sent as it is, as the command line did
        if (!value || typeof value !== 'object') continue;
        if (Array.isArray(value)) {
          throw new ObjectFolderRefusal(`its ${member} is a list`);
        }
        const holder = value as Record<string, unknown>;
        if (typeof holder.file === 'string') {
          references.push({
            file: holder.file,
            at: [member],
            label: `the ${member}`,
            put: (text) => {
              object[member] = pageInTenant(text, encoded);
            },
          });
          continue;
        }
        Object.entries(holder).forEach(([locale, reference], place) => {
          const label = `the page number ${place + 1} of the ${member}`;
          if (locale === '__proto__') {
            throw new ObjectFolderRefusal(LOCALE_PROTO);
          }
          if (!isJsonObject(reference) || typeof reference.file !== 'string') {
            throw new ObjectFolderRefusal(
              `${label} does not refer to a file by a name that is a text`
            );
          }
          references.push({
            file: reference.file,
            at: [member, locale],
            label,
            put: (text) => {
              holder[locale] = pageInTenant(text, encoded);
            },
          });
        });
      }
      return references;
    },
  };
}

/** What the tenant answered for one realm of a pull of the themes: the themes of the realm, or why they could not be read. */
type ThemesOfRealm =
  { realm: string; themes: unknown[] } | { realm: string; error: unknown };

/**
 * The finding of the split of one folder, made the finding of a pull of every realm: the id names the realm folder and then the
 * object, and a finding that has no id says which realm it is about.
 * @param {PullFinding} finding a finding of the split of the themes of one realm
 * @param {string} realmFolder the folder of the realm
 * @returns {PullFinding} the finding with `<realm folder>/<id>` for its id (`firstId` too)
 */
function inRealmFinding(
  finding: PullFinding,
  realmFolder: string
): PullFinding {
  const result: PullFinding = { ...finding };
  if (finding.id === undefined) {
    result.message = `${finding.message} (in the realm ${realmFolder})`;
  } else {
    result.id = `${realmFolder}/${finding.id}`;
  }
  if (finding.firstId !== undefined) {
    result.firstId = `${realmFolder}/${finding.firstId}`;
  }
  return result;
}

/**
 * Split what the tenant answered for each realm into a file set, and say what could not be written. Pure: no tenant, no file, no
 * output, and the answers are not changed.
 * - A realm that is not a name or a path of names (`..`, `a%2fb`, `;x`, `${x}`) is a `refused` finding and leaves no
 *   file. A realm whose read failed is an `unreadable` finding with the status of the answer, and leaves no file and
 *   no owned folder, so that a caller that cleans owned folders has nothing to remove for it. A realm whose folder is the folder
 *   of an earlier realm on a file system that ignores case or Unicode form is a `collision` finding and leaves nothing.
 * - The themes of a realm are split by the engine for a folder for each object; its findings get the realm folder in their id.
 * - Given a selection, the split of each realm keeps only what is about the selected themes (see `splitObjectFolders`), and a realm
 *   that was read and holds no theme that the selection names by id or by name is one `unreadable` finding (see `notFoundInRealm`).
 *   The findings of the realms themselves are kept as they are. The file set owns the folder of each theme that was written.
 * @param {ThemesOfRealm[]} answers what the tenant answered, realm by realm
 * @param {ObjectSelector} select Optional. A selection, as `checkSelector` of the engine made it. Default: none, and the pull is the pull of every theme
 * @returns {PullResult} the file set of every realm that was read, and the findings, realm by realm in the order given
 */
function splitThemesOfRealms(
  answers: ThemesOfRealm[],
  select?: ObjectSelector
): PullResult {
  const files: VirtualFile[] = [];
  const ownedFolders: string[] = [];
  const findings: PullFinding[] = [];
  const firstOfFolder = new Map<string, string>();
  for (const answer of answers) {
    const realmFolder = realmFolderIfName(answer.realm);
    if (realmFolder === undefined) {
      findings.push({
        kind: 'refused',
        id: answer.realm,
        message: noFolderWords(answer.realm),
      });
      continue;
    }
    if ('error' in answer) {
      findings.push({
        kind: 'unreadable',
        id: realmFolder,
        message: `the realm could not be read${statusWords(answer.error)}`,
      });
      continue;
    }
    // only a realm that leaves files or an owned folder can collide: one that failed leaves none
    const key = sameOnAnyFileSystem(`realms/${realmFolder}`);
    const first = firstOfFolder.get(key);
    if (first !== undefined) {
      findings.push({
        kind: 'collision',
        id: realmFolder,
        firstId: first,
        message: 'another realm has the same file name',
      });
      continue;
    }
    firstOfFolder.set(key, realmFolder);
    const result = splitObjectFolders({
      spec: themesSpecOf(realmFolder),
      entries: answer.themes,
      select,
    });
    files.push(...result.fileSet.files);
    ownedFolders.push(...result.fileSet.ownedFolders);
    findings.push(
      ...result.findings.map((finding) => inRealmFinding(finding, realmFolder))
    );
    // a realm that was read and holds no theme that the selection names is told so; the realms that were not read have said why
    if (select !== undefined) {
      const missing = notFoundInRealm(select, realmFolder, answer.themes);
      if (missing) findings.push(missing);
    }
  }
  return { fileSet: buildFileSet({ files, ownedFolders }), findings };
}

/**
 * Split the themes that a tenant answered into a file set: a folder for each theme in the folder of its realm, with its JSON and
 * the files of its pages. Pure: it reads no tenant and no file, and prints nothing. See `pullThemesConfig` for what the folders
 * hold and what a finding is.
 * @param {Record<string, unknown[]>} themes what the tenant answered for each realm, as `readThemes` gives the themes of a realm; they are not changed
 * @returns {PullResult} the file set, and the findings (the ids are `<realm folder>/<id>`)
 */
export function splitThemesConfig({
  themes,
}: {
  themes: Record<string, unknown[]>;
}): PullResult {
  return splitThemesOfRealms(
    Object.entries(themes).map(([realm, list]) => ({ realm, themes: list }))
  );
}

/**
 * The themes of one realm of a file set, read for a push.
 * @property {string} realm the realm, as the state names it
 * @property {string} realmFolder Optional. The folder of the realm below `realms`; not there when the realm is not a name
 * @property {ObjectFolderRead[]} reads one result for each folder of the realm that holds a theme or cannot be used, in the order of the folder names
 * @property {FrodoError} error Optional. Why the realm could not be read as a whole: it is not a name, or the reader cannot list the folder
 */
type ThemeRealmFiles = {
  realm: string;
  realmFolder?: string;
  reads: ObjectFolderRead[];
  error?: FrodoError;
};

/**
 * Read the folders of the themes of the realms of a file set: the realm that was asked for, or every folder below `realms`. The
 * root realm of a Cloud deployment is never visited. A realm that is not a name reaches nothing, and a realm whose folder of
 * themes the reader cannot list is a result with the error; the other realms are still read.
 *
 * Given a selection, every folder of a realm is listed and read as it is without one up to its JSON, and only the folders of the
 * selected themes are used (see `mergeObjectFolders`): the pages that a JSON refers to are read only for those. A folder that
 * cannot be used is left as it is, with its error, unless the theme that was selected is in another folder of the realm, and then
 * it has `skipped`. A realm in which no folder holds the theme that an id or a name selects, and none failed, is a result with an
 * error, which says so; a selection by prefix has none.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; none, or the default key, means every realm that the file set has a folder for
 * @param {State} state the state, which holds the values of the placeholders
 * @param {ObjectSelector} select Optional. A selection of the themes to read, as `selectorOrThrow` of the engine made it. Default: none, and every folder is used
 * @param {RealmOrder} order Optional. The order of the realms when no one realm was asked for (see `realmsOfTree`). Default: the order of the names of the realms
 * @returns {Promise<ThemeRealmFiles[]>} one result for each realm that was visited
 * @throws {Error} if the reader cannot list the folder `realms`: the error of the reader, as a copy without the request that failed
 */
async function readThemeRealms({
  reader,
  realm,
  state,
  select,
  order,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
  select?: ObjectSelector;
  order?: RealmOrder;
}): Promise<ThemeRealmFiles[]> {
  const results: ThemeRealmFiles[] = [];
  for (const visit of await realmsToVisit({
    realm,
    realmNames: () => realmsOfTree(reader, order, state),
    state,
  })) {
    const realmFolder = realmFolderIfName(visit);
    if (realmFolder === undefined) {
      results.push({
        realm: visit,
        reads: [],
        error: new FrodoError(noFolderSentence(visit)),
      });
      continue;
    }
    const why = subRealmRefusal(visit, 'themes');
    if (why !== undefined) {
      const asked =
        realm !== undefined && realm !== Constants.DEFAULT_REALM_KEY;
      // a folder of themes of such a realm was made to be pushed, so it is not left out without a word
      if (
        asked ||
        (await holdsFolder(reader, `realms/${realmFolder}/themes`))
      ) {
        results.push({
          realm: visit,
          realmFolder,
          reads: [],
          error: new FrodoError(why),
        });
      }
      continue;
    }
    try {
      const lists = [
        {
          reads: await mergeObjectFolders({
            spec: themesSpecOf(realmFolder),
            reader,
            state,
            select,
          }),
        },
      ];
      if (select !== undefined) {
        const why = settleSelectionOfRealm(lists, select);
        if (why !== undefined) {
          results.push({
            realm: visit,
            realmFolder,
            reads: lists[0].reads,
            error: why,
          });
          continue;
        }
      }
      results.push({ realm: visit, realmFolder, reads: lists[0].reads });
    } catch (error) {
      // mergeObjectFolders leaves the request out of every error that it throws
      results.push({
        realm: visit,
        realmFolder,
        reads: [],
        error: new FrodoError(
          `Error reading the files of the realm ${realmFolder}`,
          error
        ),
      });
    }
  }
  return results;
}

/**
 * Merge a file set back into the themes of every realm that it has a folder for: the folders of the themes of each realm are read
 * in the order of their names, and each reference of a JSON to a file of its folder is replaced by the text of the file (the two
 * script tags are encoded again). The id of a theme is the `_id` that its JSON holds, never the name of its folder. A folder that
 * cannot be used is a result of its own with the path of its JSON and the error, which never holds the id that the JSON holds or a
 * reference. Pure but for what the reader reads: only the files that the JSON refers to are read, and a file of the folder that
 * nothing refers to is left alone.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} realm Optional. The one realm to read; every realm that the file set has a folder for when it is left out
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<Record<string, ObjectFolderRead[]>>} the folders of each realm, with the theme of each folder that could be used; a realm that could not be read as a whole has one result with its error
 * @throws {Error} if the reader cannot list the folder `realms`
 */
export async function mergeThemesConfig({
  reader,
  realm,
  state,
}: {
  reader: FileSetReader;
  realm?: string;
  state: State;
}): Promise<Record<string, ObjectFolderRead[]>> {
  const merged: [string, ObjectFolderRead[]][] = [];
  for (const files of await readThemeRealms({ reader, realm, state })) {
    merged.push([
      files.realm,
      files.error
        ? [
            {
              id: files.realmFolder ?? files.realm,
              path: files.realmFolder ?? files.realm,
              error: files.error,
            },
          ]
        : files.reads,
    ]);
  }
  return Object.fromEntries(merged);
}

/**
 * Pull the themes: for every realm that is visited, read the themes of the realm with `readThemes` (one request for each realm),
 * and split them (see the facade method `pullThemesConfig`). A realm whose read fails is the finding of that realm and gives no
 * file set for it: an empty file set would own the folder, and a caller that cleans an owned folder would remove every theme that
 * it holds.
 * @param {object} options the options
 * @param {string} options.realm Optional. The one realm to pull; every realm of the deployment when it is left out
 * @param {ObjectSelector} options.select Optional. The theme or themes to put into the file set (see the facade method `pullThemesConfig`); every theme when it is left out. The requests are those of the pull of every theme. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PullResult>} the file set, and the findings
 */
export async function pullThemesConfig(options: {
  realm?: string;
  select?: ObjectSelector;
  state: State;
}): Promise<PullResult> {
  const { realm, state } = options;
  // the selection is checked first: one that is refused is the whole answer, and nothing is sent
  const { selector, refused } = selectionOfPull(options);
  if (refused !== undefined) return refused;
  if (isCloudRootRealm({ realm, state })) {
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        {
          kind: 'notice',
          id: 'root',
          message:
            'the root realm of a Cloud deployment has no objects of this type',
        },
      ],
    };
  }
  let visits: string[];
  try {
    visits = await realmsToVisit({
      realm,
      realmNames: async () =>
        (await getRealms({ state })).map((r) => listedRealm(r) as string),
      state,
    });
  } catch (error) {
    // the list of realms is the one read that no realm can stand for: the finding names the list, and nothing was read
    return {
      fileSet: buildFileSet({ files: [], ownedFolders: [] }),
      findings: [
        {
          kind: 'unreadable',
          id: 'realms',
          message: `the list of realms could not be read${statusWords(error)}`,
        },
      ],
    };
  }
  const answers: ThemesOfRealm[] = [];
  const unsupported: PullFinding[] = [];
  const asked = realm !== undefined && realm !== Constants.DEFAULT_REALM_KEY;
  for (const visit of visits) {
    // a realm that is not a name is not read: the split says so
    const folder = realmFolderIfName(visit);
    if (folder === undefined) {
      answers.push({ realm: visit, error: undefined });
      continue;
    }
    const why = subRealmRefusal(visit, 'themes', state);
    if (why !== undefined) {
      unsupported.push({
        kind: asked ? 'refused' : 'notice',
        id: folder,
        message: why,
      });
      continue;
    }
    try {
      answers.push({
        realm: visit,
        // in the realm, so that an error of the read names it
        themes: await inRealm({
          realm: visit,
          state,
          work: () => readThemes({ realm: visit, state }),
        }),
      });
    } catch (error) {
      answers.push({ realm: visit, error });
    }
  }
  const split = splitThemesOfRealms(answers, selector);
  return { ...split, findings: [...unsupported, ...split.findings] };
}

/**
 * Push the themes: read the folders of every realm (see `mergeThemesConfig`), check each theme for the ESVs that it names (a theme
 * that names one that the tenant does not hold is refused, and the others are written), and write the themes of a realm with one
 * call of `updateThemes`, which reads the theme configuration of the tenant once and writes it once. A failed write is the error
 * of every theme that was to be written in the realm; a realm that cannot be read as a whole, and a folder that cannot be used,
 * are the error of their own outcome. Nothing is thrown for them, and the other realms are written. Given a selection, only the
 * folders of the selected themes are used (see the facade method `pushThemesConfig`): a folder of another theme has no outcome and
 * nothing is read, checked or written for it.
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {string} options.realm Optional. The one realm to push; every realm folder of the file set when it is left out
 * @param {ObjectSelector} options.select Optional. The theme or themes to push (see the facade method `pushThemesConfig`); every theme when it is left out. It counts only when the options hold it themselves
 * @param {RealmOrder} options.realmOrder Optional. The order of the realms when no one realm was asked for (see the facade method `pushThemesConfig`). It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, realm by realm
 * @throws {Error} if the reader cannot list the folder `realms`, the selection is refused, or `realmOrder` is none of the two orders
 */
export async function pushThemesConfig(options: {
  reader: FileSetReader;
  realm?: string;
  select?: ObjectSelector;
  realmOrder?: RealmOrder;
  state: State;
}): Promise<PushOutcome[]> {
  // the names that files wrote are those of this push
  resetEsvNamesWrittenInFiles(options.state);
  const { reader, realm, state } = options;
  // a selection and an order that are refused throw before a folder is listed or read; both count only as members of the options
  const select = selectionOf(options);
  const selector = select === undefined ? undefined : selectorOrThrow(select);
  const order = realmOrderOf(options);
  const outcomes: PushOutcome[] = [];
  for (const files of await readThemeRealms({
    reader,
    realm,
    state,
    select: selector,
    order,
  })) {
    const { realm: visit, realmFolder } = files;
    if (files.error) {
      outcomes.push({ id: realmFolder ?? visit, error: files.error });
      continue;
    }
    const reads = files.reads;
    // why a folder is not written: its own error, then (below) what the check of the ESVs says of it
    const refusals: (Error | undefined)[] = reads.map((read) => read.error);
    // the themes of a realm are written with one write for all of them: it is decided once, when the outcome of the first folder
    // is made, and the outcome of every folder tells what was decided
    let decision: Promise<void> | undefined;
    let failure: Error | undefined;
    // a folder that is left alone (a selection found the theme in another folder) has its outcome here, among the others in the
    // order of the folders, and nothing is done for it
    const ran = await runPerObject({
      objects: reads
        .map((read, place) => ({ read, place }))
        .filter(({ read }) => skippedOf(read) === undefined)
        .map(({ read, place }) => ({
          id: ownMemberOf(read, 'object')
            ? `${realmFolder}/${ownMemberOf(read, 'shown') ?? read.id}`
            : read.path,
          place,
        })),
      work: async ({ object }) => {
        decision ??= (async () => {
          // keyed by ids that the tenant and the files choose: an id such as `__proto__` or `toString` is an id like any other
          const themeMap: Record<string, ThemeSkeleton> = Object.create(null);
          for (const [place, read] of reads.entries()) {
            if (refusals[place]) continue;
            try {
              await assertEsvPlaceholdersInDataBeforeWrite({
                data: read.object,
                fromFiles: true,
                state,
              });
              themeMap[read.id] = read.object as ThemeSkeleton;
            } catch (error) {
              // the error of a failed read of the ESVs holds the request that failed, with its headers (the bearer token)
              refusals[place] = withoutRequest(error);
            }
          }
          if (Object.keys(themeMap).length > 0) {
            try {
              await inRealm({
                realm: visit,
                state,
                work: () => updateThemes({ themeMap, realm: visit, state }),
              });
            } catch (error) {
              // the request that failed holds its headers, which hold the bearer token, and its body, which holds every theme
              failure = withoutRequest(error);
            }
          }
        })();
        await decision;
        const own = refusals[object.place];
        if (own) throw own;
        if (failure) throw failure;
      },
    });
    let next = 0;
    outcomes.push(
      ...reads.map((read) => {
        const skipped = skippedOf(read);
        return skipped === undefined ? ran[next++] : { id: read.path, skipped };
      })
    );
  }
  return outcomes;
}
