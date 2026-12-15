import { RequestFormSkeleton } from '../../api/cloud/iga/IgaRequestFormApi';
import { RequestTypeSkeleton } from '../../api/cloud/iga/IgaRequestTypeApi';
import { state } from '../../lib/FrodoLib';
import * as IgaRequestFormOps from '../../ops/cloud/iga/IgaRequestFormOps';
import * as IgaRequestTypeOps from '../../ops/cloud/iga/IgaRequestTypeOps';

// Since request forms reference request types, and vice versa, we need to keep this shared function separate so we don't run into circular import dependencies
/**
 * Deletes the type, and re-creates it if createNew is true
 * @param {RequestTypeSkeleton} type The type to delete/create
 * @param {boolean} createNew True to create a new type after deletion, false otherwise. Default: false
 */
export async function stageRequestType(
  type: RequestTypeSkeleton,
  createNew = false
) {
  try {
    await IgaRequestTypeOps.deleteRequestType({
      typeId: type.id,
      state,
    });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // ignore
  } finally {
    if (createNew) {
      await IgaRequestTypeOps.createRequestType({
        typeData: type,
        state,
      });
    }
  }
}

export const oldFormIds = new Map<string, string>();

/**
 * Deletes the form, and re-creates it if createNew is true
 * @param {RequestFormSkeleton} form The form to delete/create
 * @param {boolean} createNew True to create a new form after deletion, false otherwise. Default: false
 */
export async function stageRequestForm(
  form: RequestFormSkeleton,
  createNew = false
) {
  try {
    await IgaRequestFormOps.deleteRequestForm({
      formId: form.id,
      state,
    });
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    // ignore
  } finally {
    if (createNew) {
      const oldId = form.id;
      const imported = await IgaRequestFormOps.importRequestForms({
        importData: {
          requestForm: {
            [form.id]: form,
          },
        },
        state,
      });
      const newId = imported[0].id;
      form.id = newId;
      if (form.assignments?.length) {
        for (const assignment of form.assignments) {
          assignment.formId = newId;
        }
      }
      oldFormIds.set(newId, oldId);
    }
  }
}
