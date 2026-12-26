import { IdObjectSkeletonInterface } from '../api/ApiTypes';
import {
  deleteConfigEntity,
  getConfigEntity,
  putConfigEntity,
} from '../api/IdmConfigApi';
import Constants from '../shared/Constants';
import { State } from '../shared/State';
import {
  createProgressIndicator,
  debugMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { getMetadata } from '../utils/ExportImportUtils';
import { nameInFolder } from '../utils/FileSetPathUtils';
import { buildFileSet, type FileSetReader } from '../utils/FileSetUtils';
import {
  assertAddressableListedId,
  listedIdOf,
} from '../utils/RequestPathUtils';
import { FrodoError, isNotFoundError } from './FrodoError';
import {
  AIC_PROTECTED_ENTITIES,
  readConfigEntitiesByType,
} from './IdmConfigOps';
import { isBuiltInConfigEntity } from './internal/BuiltInConfigEntity';
import {
  nameAfterPrefix,
  refusalOfListId,
  selectionOfPush,
  statusWords,
} from './internal/FileSetEngine';
import { assertIdHasPrefix } from './internal/IdPrefix';
import {
  isJsonObject,
  mergeAndWriteObjectFolders,
  mergeObjectFolders,
  ObjectFolderRefusal,
  splitObjectFolders,
  type ObjectCompanion,
  type ObjectFolderRead,
  type ObjectFolderSpec,
  type ObjectReference,
} from './internal/ObjectFolderEngine';
import {
  ExportMetaData,
  ResultCallback,
  type ConfigTypeDescriptor,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from './OpsTypes';

export type EmailTemplate = {
  /**
   * Email template type key used to build the IDM id: 'emailTemplate/<id>'
   */
  EMAIL_TEMPLATE_TYPE: string;
  /**
   * Create an empty email template export template
   * @returns {EmailTemplateExportInterface} an empty email template export template
   */
  createEmailTemplateExportTemplate(): EmailTemplateExportInterface;
  /**
   * Get all email templates
   * @param {boolean} includeDefault Include default email templates if true, false to exclude them. Default: false
   * @returns {Promise<EmailTemplateSkeleton[]>} a promise that resolves to an array of email template objects
   */
  readEmailTemplates(
    includeDefault?: boolean
  ): Promise<EmailTemplateSkeleton[]>;
  /**
   * Get email template
   * @param {string} templateId id/name of the email template without the type prefix
   * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves an email template object
   */
  readEmailTemplate(templateId: string): Promise<EmailTemplateSkeleton>;
  /**
   * Export all email templates. The response can be saved to file as is.
   * @param {boolean} includeDefault Include default email templates if true, false to exclude them. Default: false
   * @returns {Promise<EmailTemplateExportInterface>} Promise resolving to a EmailTemplateExportInterface object.
   */
  exportEmailTemplates(
    includeDefault?: boolean
  ): Promise<EmailTemplateExportInterface>;
  /**
   * Create email template
   * @param {string} templateId id/name of the email template without the type prefix
   * @param {EmailTemplateSkeleton} templateData email template object
   * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves to an email template object
   */
  createEmailTemplate(
    templateId: string,
    templateData: EmailTemplateSkeleton
  ): Promise<EmailTemplateSkeleton>;
  /**
   * Update or create email template
   * @param {string} templateId id/name of the email template without the type prefix
   * @param {EmailTemplateSkeleton} templateData email template object
   * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves to an email template object
   */
  updateEmailTemplate(
    templateId: string,
    templateData: EmailTemplateSkeleton
  ): Promise<EmailTemplateSkeleton>;
  /**
   * Import all email templates. Every email template is tried: a template that cannot be imported does not stop the others.
   * @param {EmailTemplateExportInterface} importData import data
   * @param {ResultCallback<EmailTemplateSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every email template is passed to it as it happens (a failed template as an error that names the template and carries the cause) and a failed template does not throw: the templates that were imported are returned. Without it, the failures are collected and thrown as one error after every template was tried.
   * @returns {Promise<IdObjectSkeletonInterface[]>} a promise resolving to an array of email template objects
   * @throws {FrodoError} If one or more email templates cannot be imported and there is no result callback. The error carries one nested error per failed template.
   */
  importEmailTemplates(
    importData: EmailTemplateExportInterface,
    resultCallback?: ResultCallback<EmailTemplateSkeleton>
  ): Promise<EmailTemplateSkeleton[]>;
  /**
   * Delete all email templates. In an environment that has or may have Identity Governance the templates that it provides are left, unless `includeBuiltIns` is true (see `frodo.idm.config.isBuiltInConfigEntity`, also for when it is not known): they are not deleted and not returned.
   * @param {boolean} includeBuiltIns Optional. true to delete the built-in templates too. Only the value true does. Default: false
   * @returns {Promise<EmailTemplateSkeleton[]>} a promise that resolves to an array of the deleted email template objects
   * @throws {FrodoError} After every template was tried, naming each one that could not be deleted. A listed template whose id does not start with the prefix `emailTemplate/` (the list is read with a filter on the start of the id, so it can hold an entity of another type), is empty or blank, or holds a `?` or a `;` is not deleted and counts as one that failed, and the others are tried.
   */
  deleteEmailTemplates(
    includeBuiltIns?: boolean
  ): Promise<EmailTemplateSkeleton[]>;
  /**
   * Delete email template
   * @param {string} templateId id/name of the email template without the type prefix 'emailTemplate/'
   * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves an email template object
   * @throws {FrodoError} If the template id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
   */
  deleteEmailTemplate(templateId: string): Promise<EmailTemplateSkeleton>;
  /**
   * Pull the email templates as a file set. The pull reads them with `readEmailTemplates` (the templates that the tenant lists: the ones that the tenant gives as default templates are not read), one request, and splits what it read; it does not read the templates one by one, unless `select` names them (see below). The file set holds a folder for each template, `email-templates/<name>/`, with the JSON of the template, `<name>.json`, and a file for each text that a person edits: the page of each language, `<name>.<language>.html`, the message of each language, `<name>.<language>.md`, and the style sheet, `<name>.css`. It owns the folder `email-templates`. In the JSON each text is replaced by a reference, `{ "file": "<file name>" }`; `_rev` is kept, the keys are in order and every `${` is escaped, so that a push reads it as text. The texts are written as the tenant has them, with no `${` escaped, and each ends with a newline (one is added when the text has none). The name of a folder is the name of the template, made into a name that a file can have: the characters of a path are written as `%XX`, and a name that does not fit in a file name with the longest ending of its files is shortened and ends with a checksum of the whole name, the same for every file of the template. What cannot be written is a finding and not an error, so one bad entry does not stop the others: an entry whose id does not start with `emailTemplate/` is a `not-of-type` finding (the list is read with a filter on the start of the id), one whose id is not that prefix and one name or holds `${`, one whose pages or messages are not an object of texts, whose style sheet is not a text, one that has a language that is not a name that a file can have or is named `__proto__`, and one whose folder name another template has (the id that sorts first keeps it, also on a file system that ignores case; the other is a `collision`). A pull in which a template could not be written owns no folder, so that a caller that cleans owned folders cannot remove the folder of a template that the pull lacks. Given `select`, the pull reads only the templates that it names, one read for each name with `readEmailTemplate`, in the order that they are given, a request `GET config/emailTemplate/<name>` (a name that is given twice is read once), and no list: a template that the tenant does not list as one of its own, because it gives it as a default template, is read when it is named. The files of a template are the files that the pull of all the templates writes for it, byte for byte (the same folder, the same names, the same cut and checksum of a long name), but for what only the whole list can tell: another template that was not named, whose folder name the named one would also have (they differ only in case or Unicode form), is not looked for, as the list is not read. The set owns the folder of each template that it wrote, `email-templates/<name>`, and no other folder, and in particular not `email-templates`: a caller that cleans owned folders replaces the files of the templates that were named and leaves every other template alone (a template that it could not read or write owns no folder, so what lies there stays). A named template that the tenant does not have (the answer is 404), one that cannot be read (the finding holds the status of the answer, never its text) or that is answered with another id than the one that was asked for, and one that cannot be written are findings that name the template (`emailTemplate/<name>`), and the other templates are still pulled; the findings of the names come first, in the order that the names are given, and then the findings of the templates that could not be written. A name that is not one name of a request (it is empty, `.` or `..`, holds a slash, a backslash, `?`, `#`, `%`, `${`, a control character or a lone surrogate, has no name before a `;` (`;x`, `.;x`, `..;x`), starts or ends with a blank, or is not a text) is a `refused` finding and nothing is sent for it. An empty list of names reads nothing, sends nothing and owns no folder: the answer is one `notice` finding and no error. `select` that is not a list is one `refused` finding, and nothing is read. Nothing is written: the caller writes the file set where it wants it.
   * @param {string[]} select Optional. The names of the templates to read, without the prefix `emailTemplate/` (`welcome`, not `emailTemplate/welcome`); every template that the tenant lists is read when it is left out
   * @returns {Promise<PullResult>} a promise resolving to the file set and the findings of the pull
   * @throws {FrodoError} if `select` is left out and the email templates cannot be read, or the answer of the tenant holds no list; a template that is named and cannot be read is a finding and not an error
   */
  pullEmailTemplatesConfig(select?: string[]): Promise<PullResult>;
  /**
   * Push the email templates from a file set: list the folders of `email-templates` through the reader (only directories are read, in the order of their names; a file that lies there is ignored), read the JSON of each, `<folder>/<folder>.json`, and fill its placeholders (`${NAME}`) with the values that the state holds (and, when the switch of the state for it is on, with the variables of the process). A page, a message and the style sheet are the files that the JSON refers to, `{ "file": "<file name>" }`, below the folder of the template, read as they are, with no placeholder filled and no `${` unescaped. A reference is the one that a pull wrote: one that a placeholder made, one that holds a placeholder, one that leaves the folder and one that is not a text is refused, and so is the reference of a page or a message of a language named `__proto__`. Each template is imported with `importEmailTemplates`, one template at a time (one update request). The id of a template is the `_id` that its JSON holds and never the name of its folder: it has to be `emailTemplate/` and one name and hold no `${`, and the later of two folders that hold one id fails. A template that the tenant protects (PingOne Advanced Identity Cloud refuses an update of some of the templates that it provides) is an outcome with `skipped` and no error. A folder without its JSON or without a file that its JSON refers to, a JSON that is not an object, a text that is not JSON once the placeholders are filled, a placeholder that has no value, and a folder whose name is not one name of a file are the error of the outcome of that folder, and the other templates are pushed. The message of the error of a folder that cannot be used holds the path of its JSON and no id and no text. The id of the outcome of a template that was written, or whose write failed, is the `_id` that its JSON holds, and an `_id` with a placeholder in it is the text of the file and never the value that the state holds for the name; the message of a failed write, `Error processing <id>`, holds that id, and the errors under it are the errors of the write, which name the object by the id that the request went to (the id with the value of the state). A file whose `_id` is one placeholder without quotes (`"_id": ${ID}`) is named by the path of its JSON, also when it is written. A failed write is kept as a copy of its error without the request: the headers (the bearer token) and the body (the texts) of the request are not in it. A folder of the type that does not exist is nothing to push: the result is empty. The push takes no result callback: the outcomes say how it ended. Given `select`, the push writes the selected templates only: the template whose `_id` is an id (`{ id }`), the template with a name (`{ name }`, the part of the id after `emailTemplate/`) or the templates whose name starts with one of the prefixes (`{ prefixes }`), exactly one of the three. The folders are read as they are for every template up to their JSON, with the placeholders filled, and the object that a JSON holds is matched before anything else of it is checked: the folder of another template is not used, whatever else is wrong with it (it has no outcome, its texts are not read, its ESVs are not checked and nothing is sent for it). A folder whose JSON cannot be read as an object is the error of its outcome, unless a selected template was found in another folder: then its outcome is `skipped` and has no error. A folder that is not there to read its JSON from stays an error. Every folder that holds a selected id which another folder holds too fails, so that none of them is picked without a word (without `select` the later one fails). When no folder holds the template that an id or a name selects, there is one outcome more, the last, whose id is that id or name and whose error says so, also when other folders failed; a selection by prefix that matches nothing has none. A selection that is refused (see `ObjectSelector`) throws before a folder is listed or read, with a message that holds nothing of what the caller gave.
   * @param {FileSetReader} reader the reader of the file set
   * @param {ObjectSelector} select Optional. The templates to push: `{ id }`, `{ name }` or `{ prefixes }`; every folder when it is left out
   * @returns {Promise<PushOutcome[]>} a promise resolving to one outcome for each folder, in the order of the folder names: the id of the template (the `_id` that its JSON holds, or the text of the file for an `_id` with a placeholder in it), or the path of its JSON when the folder could not be used or its `_id` is one placeholder without quotes, and the error, if there was one
   * @throws {FrodoError} if the reader cannot list the folder `email-templates`, or the selection is refused
   */
  pushEmailTemplatesConfig(
    reader: FileSetReader,
    select?: ObjectSelector
  ): Promise<PushOutcome[]>;
};

export default (state: State): EmailTemplate => {
  return {
    EMAIL_TEMPLATE_TYPE,
    createEmailTemplateExportTemplate(): EmailTemplateExportInterface {
      return createEmailTemplateExportTemplate({ state });
    },
    async readEmailTemplates(includeDefault: boolean = false): Promise<any> {
      return readEmailTemplates({ includeDefault, state });
    },
    async readEmailTemplate(templateId: string): Promise<any> {
      return readEmailTemplate({ templateId, state });
    },
    async exportEmailTemplates(
      includeDefault: boolean = false
    ): Promise<EmailTemplateExportInterface> {
      return exportEmailTemplates({ includeDefault, state });
    },
    async createEmailTemplate(
      templateId: string,
      templateData: EmailTemplateSkeleton
    ): Promise<any> {
      return createEmailTemplate({ templateId, templateData, state });
    },
    async updateEmailTemplate(
      templateId: string,
      templateData: EmailTemplateSkeleton
    ): Promise<any> {
      return updateEmailTemplate({ templateId, templateData, state });
    },
    importEmailTemplates(
      importData: EmailTemplateExportInterface,
      resultCallback: ResultCallback<EmailTemplateSkeleton> = undefined
    ): Promise<EmailTemplateSkeleton[]> {
      return importEmailTemplates({ importData, resultCallback, state });
    },
    async deleteEmailTemplates(
      includeBuiltIns = false
    ): Promise<EmailTemplateSkeleton[]> {
      return deleteEmailTemplates({ includeBuiltIns, state });
    },
    async deleteEmailTemplate(
      templateId: string
    ): Promise<EmailTemplateSkeleton> {
      return deleteEmailTemplate({ templateId, state });
    },
    async pullEmailTemplatesConfig(select?: string[]): Promise<PullResult> {
      return pullEmailTemplatesConfig({ select, state });
    },
    async pushEmailTemplatesConfig(
      reader: FileSetReader,
      select?: ObjectSelector
    ): Promise<PushOutcome[]> {
      return pushEmailTemplatesConfig({ reader, select, state });
    },
  };
};

/**
 * Email template type key used to build the IDM id: 'emailTemplate/<id>'
 */
export const EMAIL_TEMPLATE_TYPE = 'emailTemplate';

export type EmailTemplateSkeleton = IdObjectSkeletonInterface & {
  defaultLocale?: string;
  displayName?: string;
  enabled?: boolean;
  from: string;
  subject: Record<string, string>;
  message?: Record<string, string>;
  html?: Record<string, string>;
};

export interface EmailTemplateExportInterface {
  meta?: ExportMetaData;
  emailTemplate: Record<string, EmailTemplateSkeleton>;
}

export function createEmailTemplateExportTemplate({
  state,
}: {
  state: State;
}): EmailTemplateExportInterface {
  return {
    meta: getMetadata({ state }),
    emailTemplate: {},
  } as EmailTemplateExportInterface;
}

/**
 * Get all email templates
 * @param {boolean} includeDefault Include default email templates if true, false to exclude them. Default: false
 * @returns {Promise<EmailTemplateSkeleton[]>} a promise that resolves to an array of email template objects
 */
export async function readEmailTemplates({
  includeDefault = false,
  state,
}: {
  includeDefault?: boolean;
  state: State;
}): Promise<EmailTemplateSkeleton[]> {
  try {
    const templates = await readConfigEntitiesByType({
      type: EMAIL_TEMPLATE_TYPE,
      includeDefault,
      state,
    });
    return templates as EmailTemplateSkeleton[];
  } catch (error) {
    throw new FrodoError(`Error reading email templates`, error);
  }
}

/**
 * Get email template
 * @param {string} templateId id/name of the email template without the type prefix
 * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves an email template object
 */
export async function readEmailTemplate({
  templateId,
  state,
}: {
  templateId: string;
  state: State;
}): Promise<EmailTemplateSkeleton> {
  try {
    return await getConfigEntity({
      entityId: `${EMAIL_TEMPLATE_TYPE}/${templateId}`,
      state,
    });
  } catch (error) {
    throw new FrodoError(`Error reading email template ${templateId}`, error);
  }
}

/**
 * Export all email templates. The response can be saved to file as is.
 * @param {boolean} includeDefault Include default email templates if true, false to exclude them. Default: false
 * @returns {Promise<EmailTemplateExportInterface>} Promise resolving to a EmailTemplateExportInterface object.
 */
export async function exportEmailTemplates({
  includeDefault = false,
  state,
}: {
  includeDefault: boolean;
  state: State;
}): Promise<EmailTemplateExportInterface> {
  try {
    debugMessage({
      message: `EmailTemplateOps.exportEmailTemplates: start`,
      state,
    });
    const exportData = createEmailTemplateExportTemplate({ state });
    const emailTemplates = await readEmailTemplates({ includeDefault, state });
    const indicatorId = createProgressIndicator({
      total: emailTemplates.length,
      message: 'Exporting email templates...',
      state,
    });
    for (const emailTemplate of emailTemplates) {
      const templateId = emailTemplate._id.replace(
        `${EMAIL_TEMPLATE_TYPE}/`,
        ''
      );
      updateProgressIndicator({
        id: indicatorId,
        message: `Exporting email template ${templateId}`,
        state,
      });
      exportData.emailTemplate[templateId] = emailTemplate;
    }
    stopProgressIndicator({
      id: indicatorId,
      message: `Exported ${emailTemplates.length} email templates.`,
      state,
    });
    debugMessage({
      message: `EmailTemplateOps.exportEmailTemplates: end`,
      state,
    });
    return exportData;
  } catch (error) {
    throw new FrodoError(`Error exporting email templates`, error);
  }
}

/**
 * Create email template
 * @param {string} templateId id/name of the email template without the type prefix
 * @param {EmailTemplateSkeleton} templateData email template object
 * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves to an email template object
 */
export async function createEmailTemplate({
  templateId,
  templateData,
  state,
}: {
  templateId: string;
  templateData: EmailTemplateSkeleton;
  state: State;
}): Promise<EmailTemplateSkeleton> {
  debugMessage({
    message: `EmailTemplateOps.createEmailTemplate: start`,
    state,
  });
  try {
    await readEmailTemplate({
      templateId,
      state,
    });
  } catch (error) {
    if (!isNotFoundError(error)) {
      throw new FrodoError(
        `Error checking if email template ${templateId} already exists`,
        error
      );
    }
    try {
      const result = await putConfigEntity({
        entityId: `${EMAIL_TEMPLATE_TYPE}/${templateId}`,
        entityData: templateData,
        state,
      });
      debugMessage({
        message: `EmailTemplateOps.createEmailTemplate: end`,
        state,
      });
      return result as EmailTemplateSkeleton;
    } catch (error) {
      throw new FrodoError(
        `Error creating email template ${templateId}`,
        error
      );
    }
  }
  throw new FrodoError(`Email template ${templateId} already exists!`);
}

/**
 * Update or create email template
 * @param {string} templateId id/name of the email template without the type prefix
 * @param {EmailTemplateSkeleton} templateData email template object
 * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves to an email template object
 */
export async function updateEmailTemplate({
  templateId,
  templateData,
  state,
}: {
  templateId: string;
  templateData: EmailTemplateSkeleton;
  state: State;
}): Promise<EmailTemplateSkeleton> {
  try {
    const template = await putConfigEntity({
      entityId: `${EMAIL_TEMPLATE_TYPE}/${templateId}`,
      entityData: templateData,
      state,
    });
    return template as EmailTemplateSkeleton;
  } catch (error) {
    throw new FrodoError(`Error updating email template ${templateId}`, error);
  }
}

/**
 * Import all email templates. Every email template is tried: a template that cannot be imported does not stop the others.
 * @param {EmailTemplateExportInterface} importData email template import data.
 * @param {ResultCallback<EmailTemplateSkeleton>} resultCallback Optional callback to process individual results. When given, the outcome of every email template is passed to it as it happens (a failed template as an error that names the template and carries the cause) and a failed template does not throw: the templates that were imported are returned. Without it, the failures are collected and thrown as one error after every template was tried.
 * @returns {Promise<SocialIdpSkeleton[]>} a promise resolving to an array of email template objects
 * @throws {FrodoError} If one or more email templates cannot be imported and there is no result callback. The error carries one nested error per failed template.
 */
export async function importEmailTemplates({
  importData,
  resultCallback = undefined,
  state,
}: {
  importData: EmailTemplateExportInterface;
  resultCallback?: ResultCallback<EmailTemplateSkeleton>;
  state: State;
}): Promise<EmailTemplateSkeleton[]> {
  debugMessage({
    message: `EmailTemplateOps.importEmailTemplates: start`,
    state,
  });
  const response = [];
  const errors = [];
  for (const templateId of Object.keys(importData.emailTemplate)) {
    let imported: EmailTemplateSkeleton;
    let failed = false;
    let failure: any;
    try {
      debugMessage({
        message: `EmailTemplateOps.importEmailTemplates: ${templateId}`,
        state,
      });
      imported = await updateEmailTemplate({
        templateId,
        templateData: importData.emailTemplate[templateId],
        state,
      });
    } catch (e) {
      failed = true;
      failure = e;
    }
    // the callback is called outside the try: an exception of the callback must
    // not be taken for a failed import and reported a second time
    if (!failed) {
      response.push(imported);
      if (resultCallback) resultCallback(undefined, imported);
    } else if (
      // protected entities (e.g. root realm email templates)
      !(
        state.getDeploymentType() === Constants.CLOUD_DEPLOYMENT_TYPE_KEY &&
        AIC_PROTECTED_ENTITIES.includes(
          `${EMAIL_TEMPLATE_TYPE}/${templateId}`
        ) &&
        failure.httpStatus === 403 &&
        failure.httpCode === 'ERR_BAD_REQUEST'
      )
    ) {
      if (resultCallback) {
        resultCallback(
          new FrodoError(
            `Error importing email template ${templateId}`,
            failure
          ),
          undefined
        );
      } else {
        errors.push(failure);
      }
    }
  }
  if (errors.length > 0) {
    throw new FrodoError(`Error importing email templates`, errors);
  }
  debugMessage({
    message: `EmailTemplateOps.importEmailTemplates: end`,
    state,
  });
  return response;
}

/**
 * Delete all email templates. The built-in templates (see `frodo.idm.config.isBuiltInConfigEntity`) are left, unless `includeBuiltIns` is true.
 * @param {boolean} includeBuiltIns Optional. true to delete the built-in templates too. Default: false
 * @returns {Promise<EmailTemplateSkeleton[]>} a promise that resolves to an array of the deleted email template objects
 * @throws {FrodoError} After every template was tried, naming each one that could not be deleted. A listed template whose id does not start with the prefix `emailTemplate/` (the list is read with a filter on the start of the id, so it can hold an entity of another type), is empty or blank, or holds a `?` or a `;` is not deleted and counts as one that failed, and the others are tried.
 */
export async function deleteEmailTemplates({
  includeBuiltIns = false,
  state,
}: {
  includeBuiltIns?: boolean;
  state: State;
}): Promise<EmailTemplateSkeleton[]> {
  const errors: Error[] = [];
  try {
    debugMessage({
      message: `EmailTemplateOps.deleteEmailTemplates: start`,
      state,
    });
    const result: EmailTemplateSkeleton[] = [];
    const templates = await readEmailTemplates({ state });
    for (const template of templates) {
      // the id is read once, as an own data property: what is checked is what is deleted
      const id = listedIdOf(template) as string;
      // only the value true deletes the built-in templates
      if (
        includeBuiltIns !== true &&
        isBuiltInConfigEntity({ entity: template, id, state })
      ) {
        debugMessage({
          message: `EmailTemplateOps.deleteEmailTemplates: left the built-in '${id}'`,
          state,
        });
        continue;
      }
      try {
        // the list is read with a filter on the start of the id, and an entity of another type can start with the same letters: it
        // is not an email template, and it is one failed template, as before, and the others are tried
        assertIdHasPrefix(id, `${EMAIL_TEMPLATE_TYPE}/`, 'email template id');
        assertAddressableListedId(id, 'email template id');
        debugMessage({
          message: `EmailTemplateOps.deleteEmailTemplates: '${id}'`,
          state,
        });
        result.push(
          (await deleteConfigEntity({
            entityId: id,
            state,
          })) as EmailTemplateSkeleton
        );
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw new FrodoError(`Error deleting email templates`, errors);
    }
    debugMessage({
      message: `EmailTemplateOps.deleteEmailTemplates: end`,
      state,
    });
    return result;
  } catch (error) {
    // re-throw previously caught errors
    if (errors.length > 0) {
      throw error;
    }
    throw new FrodoError(`Error deleting email templates`, error);
  }
}

/**
 * Delete email template
 * @param {string} templateId id/name of the email template without the type prefix 'emailTemplate/'
 * @returns {Promise<EmailTemplateSkeleton>} a promise that resolves an email template object
 * @throws {FrodoError} If the template id leaves the route of the request. The request path guard of the library refuses it, and nothing is sent.
 */
export async function deleteEmailTemplate({
  templateId,
  state,
}: {
  templateId: string;
  state: State;
}): Promise<EmailTemplateSkeleton> {
  try {
    const template = await deleteConfigEntity({
      entityId: `${EMAIL_TEMPLATE_TYPE}/${templateId}`,
      state,
    });
    return template as EmailTemplateSkeleton;
  } catch (error) {
    throw new FrodoError(`Error deleting email template ${templateId}`, error);
  }
}

// ── The email templates as a file set ───────────────────────────────────────────────────────────────────────────────
//
// An email template is a config entity `emailTemplate/<name>` with its subject, its pages and messages (one for each language) and
// its style sheet. The type has a folder for each template, `email-templates/<name>/`, which holds `<name>.json` and the files that
// were taken out of it: the pages, `<name>.<language>.html`, the messages, `<name>.<language>.md`, and the style sheet,
// `<name>.css`; the engine for such types is `internal/ObjectFolderEngine.ts`. This module says what is its own: which entries are
// templates, which texts are taken out, what the files are called, and which write puts a template back.

/** The folder of the email templates in a file set: a folder for each template is below it. */
const EMAIL_TEMPLATES_FOLDER = 'email-templates';

/** The start of the id of an email template: the type, and the name of the template after the slash. */
const EMAIL_TEMPLATE_ID_PREFIX = `${EMAIL_TEMPLATE_TYPE}/`;

/**
 * Why a language that is named `__proto__` is refused. The writer of the JSON files of a file set and the update of an IDM config
 * entity both copy an object key by key, and a key `__proto__` is not copied (an assignment to it sets the prototype of the copy), so
 * the page of such a language would be written to a file that no reference of the JSON names, or would not be sent.
 */
const LANGUAGE_PROTO = 'a language is named __proto__, which cannot be written';

/** The two properties that hold a text for each language, and the extension of the file of each text. */
const LANGUAGE_PROPERTIES = [
  { property: 'html', extension: 'html', words: 'page' },
  { property: 'message', extension: 'md', words: 'message' },
] as const;

/**
 * The texts of one property that are taken out of a template, for each language: the name of the language as the file name has
 * it, and the text.
 * @param {Record<string, unknown>} template the template, as the tenant has it
 * @param {'html' | 'message'} property the property
 * @returns {{ language: string; name: string; text: string }[]} the texts in the order of the languages of the template; none when the property is not there
 * @throws {ObjectFolderRefusal} if the property is not an object of texts, or a language is not a name that a file can have, or is named `__proto__`
 */
function textsOfLanguages(
  template: Record<string, unknown>,
  property: 'html' | 'message'
): { language: string; name: string; text: string }[] {
  const value = template[property];
  if (value === undefined || value === null) return [];
  if (!isJsonObject(value)) {
    throw new ObjectFolderRefusal(
      `its ${property === 'html' ? 'pages are' : 'messages are'} not an object of texts`
    );
  }
  return Object.entries(value).map(([language, text]) => {
    if (typeof text !== 'string') {
      throw new ObjectFolderRefusal(
        `a ${property === 'html' ? 'page' : 'message'} is not a text`
      );
    }
    if (language === '__proto__') throw new ObjectFolderRefusal(LANGUAGE_PROTO);
    try {
      return { language, name: nameInFolder(language), text };
    } catch {
      throw new ObjectFolderRefusal(
        'a language is not a name that a file can have'
      );
    }
  });
}

/**
 * The longest ending that a file of one template has after the name of the template: `.json` for the file of the template,
 * `.<language>.html` and `.<language>.md` for each page and message, and `.css` for the style sheet. Counted in bytes, and the
 * first of the longest one when two are as long.
 * @param {string[]} endings the endings
 * @returns {string} the longest one
 */
function longestEnding(endings: string[]): string {
  return endings.reduce((longest, ending) =>
    Buffer.byteLength(ending) > Buffer.byteLength(longest) ? ending : longest
  );
}

/** The type of the email templates, which the spec and the descriptor share. */
const EMAIL_TEMPLATES_TYPE = {
  key: 'email-templates',
  secrets: 'pending',
} as const;

/** What the engine for a folder for each object is told about the email templates. */
const EMAIL_TEMPLATES_SPEC: ObjectFolderSpec = {
  // a selection of a push names a template by its `_id`, and by the name after the prefix of the ids
  selection: {
    noun: 'email template',
    nameOf: nameAfterPrefix(EMAIL_TEMPLATE_ID_PREFIX),
    leavesUnreadable: true,
    refusesEveryDuplicate: true,
  },
  folder: EMAIL_TEMPLATES_FOLDER,
  idPrefix: EMAIL_TEMPLATE_ID_PREFIX,
  type: EMAIL_TEMPLATES_TYPE,
  // the command line kept `_rev` of an email template
  keepRev: true,
  missingFileFails: true,
  planOf: (entry, id) => {
    const pages = textsOfLanguages(entry, 'html');
    const messages = textsOfLanguages(entry, 'message');
    const styles = entry.styles;
    if (styles !== undefined && styles !== null && typeof styles !== 'string') {
      throw new ObjectFolderRefusal('its style sheet is not a text');
    }
    // an empty style sheet is not taken out: there is no text to edit
    const hasStyles = typeof styles === 'string' && styles !== '';
    const suffix = longestEnding([
      '.json',
      ...(hasStyles ? ['.css'] : []),
      ...pages.map(({ name }) => `.${name}.html`),
      ...messages.map(({ name }) => `.${name}.md`),
    ]);
    return {
      name: id.slice(EMAIL_TEMPLATE_ID_PREFIX.length),
      suffix,
      extract: (stem) => {
        const companions: ObjectCompanion[] = [];
        const object: Record<string, unknown> = { ...entry };
        for (const { property, extension } of LANGUAGE_PROPERTIES) {
          const texts = property === 'html' ? pages : messages;
          if (texts.length === 0) continue;
          object[property] = Object.fromEntries(
            texts.map(({ language, name, text }) => {
              const file = `${stem}.${name}.${extension}`;
              companions.push({ name: file, text });
              return [language, { file }];
            })
          );
        }
        if (hasStyles) {
          companions.push({ name: `${stem}.css`, text: styles });
          object.styles = { file: `${stem}.css` };
        }
        return { object, companions };
      },
    };
  },
  referencesOf: (object) => {
    const references: ObjectReference[] = [];
    for (const { property, words } of LANGUAGE_PROPERTIES) {
      const texts = object[property];
      // a text (or nothing) is not a list of references: it is sent as it is, as the command line did
      if (!texts || typeof texts !== 'object') continue;
      if (Array.isArray(texts)) {
        throw new ObjectFolderRefusal(`its ${words}s are a list`);
      }
      Object.entries(texts).forEach(([language, reference], place) => {
        const label = `the ${words} number ${place + 1}`;
        if (language === '__proto__')
          throw new ObjectFolderRefusal(LANGUAGE_PROTO);
        if (!isJsonObject(reference) || typeof reference.file !== 'string') {
          throw new ObjectFolderRefusal(
            `${label} does not refer to a file by a name that is a text`
          );
        }
        references.push({
          file: reference.file,
          at: [property, language],
          label,
          put: (text) => {
            (texts as Record<string, unknown>)[language] = text;
          },
        });
      });
    }
    const styles = object.styles;
    if (styles && typeof styles === 'object') {
      if (!isJsonObject(styles) || typeof styles.file !== 'string') {
        throw new ObjectFolderRefusal(
          'the style sheet does not refer to a file by a name that is a text'
        );
      }
      references.push({
        file: styles.file,
        at: ['styles'],
        label: 'the style sheet',
        put: (text) => {
          object.styles = text;
        },
      });
    }
    return references;
  },
};

/**
 * Split the email templates that a tenant answered into a file set: a folder for each template with its JSON and the files of
 * its texts. Pure: it reads no tenant and no file. See `pullEmailTemplatesConfig` for what the folders hold and what a finding
 * is.
 * @param {unknown[]} templates the email templates, as `readEmailTemplates` gives them; they are not changed
 * @returns {PullResult} the file set and the findings
 */
export function splitEmailTemplatesConfig(templates: unknown[]): PullResult {
  return splitObjectFolders({
    spec: EMAIL_TEMPLATES_SPEC,
    entries: templates,
  });
}

/**
 * Read the folders of the email templates of a file set for a push: the JSON of each template with its texts in the place of the
 * references. Pure but for what the reader reads. See `pushEmailTemplatesConfig` for what is refused.
 * @param {FileSetReader} reader the reader of the file set
 * @param {State} state the state, which holds the values of the placeholders
 * @returns {Promise<ObjectFolderRead[]>} one result for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the email templates
 */
export async function mergeEmailTemplatesConfig({
  reader,
  state,
}: {
  reader: FileSetReader;
  state: State;
}): Promise<ObjectFolderRead[]> {
  return mergeObjectFolders({ spec: EMAIL_TEMPLATES_SPEC, reader, state });
}

/**
 * What a pull says when it was given a selection that names nothing: nothing was read, and nothing is wrong.
 */
const NOTHING_NAMED = 'no email template was named, so none was read';

/**
 * Pull the email templates that were named: read each with `readEmailTemplate`, one request for each name, and split what was
 * read (see `pullEmailTemplatesConfig`). The names are checked before any request: a name that is not a text, or not one name of a
 * request, is a `refused` finding and nothing is sent for it. A template that cannot be read, or that the tenant answers with
 * another id, is a finding and the others are read. The set owns the folder of each template that was written and no other.
 * @param {string[]} select the names of the templates, without the prefix
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set and the findings
 */
async function pullSelectedEmailTemplates({
  select,
  state,
}: {
  select: string[];
  state: State;
}): Promise<PullResult> {
  const noFiles = buildFileSet({ files: [], ownedFolders: [] });
  if (!Array.isArray(select)) {
    return {
      fileSet: noFiles,
      findings: [
        {
          kind: 'refused',
          message: 'the names of the email templates are not a list',
        },
      ],
    };
  }
  if (select.length === 0) {
    return {
      fileSet: noFiles,
      findings: [{ kind: 'notice', message: NOTHING_NAMED }],
    };
  }
  const findings: PullFinding[] = [];
  const read: unknown[] = [];
  // a name that is given twice is read once
  for (const name of new Set(select)) {
    if (typeof name !== 'string') {
      findings.push({
        kind: 'refused',
        message: 'the name of an email template is not a text',
      });
      continue;
    }
    const id = `${EMAIL_TEMPLATE_ID_PREFIX}${name}`;
    // the id that a name makes has to be an id of the type, as the split of the list asks of the id that the tenant gave: a name
    // that is not one name of a request never reaches one
    const refusal = refusalOfListId(id, EMAIL_TEMPLATE_ID_PREFIX);
    if (refusal) {
      findings.push(refusal);
      continue;
    }
    let answer: unknown;
    try {
      answer = await readEmailTemplate({ templateId: name, state });
    } catch (error) {
      findings.push({
        kind: 'unreadable',
        id,
        message: isNotFoundError(error)
          ? `the tenant has no email template of this name${statusWords(error)}`
          : `it could not be read from the tenant${statusWords(error)}`,
      });
      continue;
    }
    // the answer is the template that was asked for, or it is not one: the file of another id would be a file that was not named
    if (!isJsonObject(answer) || answer._id !== id) {
      findings.push({
        kind: 'unreadable',
        id,
        message:
          'the tenant did not answer with the email template that was asked for',
      });
      continue;
    }
    read.push(answer);
  }
  const split = splitEmailTemplatesConfig(read);
  // the folder of each template that was written: its whole content is what the pull described, so a caller that cleans it removes
  // only what the tenant no longer has for that template, and the folder of the type, which the other templates lie in, is not owned
  const folders = new Set(
    split.fileSet.files.map(({ path }) => path.split('/', 2).join('/'))
  );
  return {
    fileSet: buildFileSet({
      files: split.fileSet.files,
      ownedFolders: [...folders],
    }),
    findings: [...findings, ...split.findings],
  };
}

/**
 * Pull the email templates: read them with `readEmailTemplates`, one request, and split them, or, given `select`, read the
 * templates that it names, one request for each, and split those (see `pullEmailTemplatesConfig`).
 * @param {string[]} select Optional. The names of the templates to read, without the prefix; every template that the tenant lists when it is left out
 * @param {State} state the state
 * @returns {Promise<PullResult>} the file set and the findings
 * @throws {FrodoError} if `select` is left out and the email templates cannot be read, or the answer of the tenant holds no list
 */
export async function pullEmailTemplatesConfig({
  select,
  state,
}: {
  select?: string[];
  state: State;
}): Promise<PullResult> {
  if (select === undefined) {
    return splitEmailTemplatesConfig(await readEmailTemplates({ state }));
  }
  return pullSelectedEmailTemplates({ select, state });
}

/**
 * Push the email templates: merge the folders, and import each template with `importEmailTemplates` (see
 * `pushEmailTemplatesConfig`).
 * @param {object} options the options
 * @param {FileSetReader} options.reader the reader of the file set
 * @param {ObjectSelector} options.select Optional. The templates to push (see the facade method); every folder when it is left out. It counts only when the options hold it themselves
 * @param {State} options.state the state
 * @returns {Promise<PushOutcome[]>} one outcome for each folder, in the order of the folder names
 * @throws {FrodoError} if the reader cannot list the folder of the email templates, or the selection is refused
 */
export async function pushEmailTemplatesConfig(options: {
  reader: FileSetReader;
  select?: ObjectSelector;
  state: State;
}): Promise<PushOutcome[]> {
  const { reader, state } = options;
  return mergeAndWriteObjectFolders({
    spec: EMAIL_TEMPLATES_SPEC,
    reader,
    state,
    select: selectionOfPush(options),
    write: async (template, id) => {
      // one call for each template, as the command line made it for all of them: the requests are the same, in the same order
      const imported = await importEmailTemplates({
        importData: {
          emailTemplate: {
            [id.slice(EMAIL_TEMPLATE_ID_PREFIX.length)]:
              template as EmailTemplateSkeleton,
          },
        },
        state,
      });
      // a template that the tenant protects is skipped inside the import, without an error: nothing came back
      if (imported.length === 0) {
        return {
          skipped:
            'the tenant protects this email template and did not update it',
        };
      }
    },
  });
}

/**
 * The email templates in the registry of the configuration types. The type is a global type of the deployments that keep them in
 * the configuration of IDM, and is static. The order numbers are the place of the type in the Cloud list of the full pull (the
 * 10th) and in the list of static types that the full static pull and push share (the 11th), in tens.
 */
export const emailTemplatesConfigType: ConfigTypeDescriptor = {
  ...EMAIL_TEMPLATES_TYPE,
  scope: 'global',
  isStatic: true,
  deployments: ['cloud', 'forgeops'],
  exportOrder: 100,
  importOrder: 110,
  pull: pullEmailTemplatesConfig,
  push: pushEmailTemplatesConfig,
};
