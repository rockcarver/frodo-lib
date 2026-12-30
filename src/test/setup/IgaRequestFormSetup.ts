import {
  assignRequestForm,
  RequestFormForm,
  RequestFormSkeleton,
} from '../../api/cloud/iga/IgaRequestFormApi';
import { state } from '../../index';
import * as IgaRequestFormOps from '../../ops/cloud/iga/IgaRequestFormOps';
import {
  autoSetupPolly,
  setupPollyRecordingContext,
} from '../../utils/AutoSetupPolly';
import { orderedMatchRequestsBy } from '../../utils/PollyUtils';
import * as RequestTypeTestData from './IgaRequestTypeSetup';
import { oldFormIds, stageRequestForm, stageRequestType } from './SharedSetup';

const EXAMPLE_FORM: RequestFormForm = {
  fields: [
    {
      id: '6d75f47e-3c06-4d62-bc3e-4952499937b7',
      fields: [
        {
          id: '9c4ef3b4-2edd-4027-ae1a-1959a0b2d9b5',
          model: 'text',
          type: 'string',
          label: 'This is my test form',
          description: 'This is text',
          validation: {
            required: true,
            regex: {
              pattern: '[a-zA-Z]+',
              message: 'Needs to include text',
            },
          },
          layout: {
            columns: 12,
            offset: 0,
          },
          defaultValue: 'Awesome',
          readOnly: true,
          customSlot: false,
          onChangeEvent: {
            type: 'script',
            script: '// My\n// onChange\n// script',
          },
        },
      ],
    },
    {
      id: '159d9344-4e0a-484b-b4fc-92bcfd306631',
      fields: [
        {
          id: 'a8ccff5e-f49c-42df-9d62-8a167b5366cd',
          model: 'utilities',
          type: 'section',
          validation: {},
          layout: {
            columns: 12,
            offset: 0,
          },
          customSlot: false,
          header: 'Utilities Header',
          footer: 'Utilities Footer',
          fields: [
            {
              id: 'f9d9bebf-f607-4d8d-aa42-b1aaa9f7fbdc',
              fields: [
                {
                  id: '1db49b25-5280-4da9-9e0a-ed61d3df7332',
                  type: 'formText',
                  validation: {},
                  layout: {
                    columns: 8,
                    offset: 2,
                  },
                  formText: 'Form Text',
                  customSlot: 'formText',
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: '14c257ee-030f-454e-8c73-71eccf2e2a39',
      fields: [
        {
          id: 'bded6069-4b45-434d-be07-93a6882a5847',
          model: 'customFields',
          type: 'section',
          validation: {},
          layout: {
            columns: 12,
            offset: 0,
          },
          customSlot: false,
          header: 'Custom Fields Header',
          footer: 'Custom Fields Footer',
          fields: [
            {
              id: 'eafc0754-2941-4af4-96e7-872b3bd7e88c',
              fields: [
                {
                  id: 'fffd5f49-241e-4985-a15c-448fe1a97bdf',
                  model: 'textArea',
                  type: 'textarea',
                  label: 'Text Area',
                  description: 'This is a text area',
                  validation: {
                    required: false,
                    regex: {},
                  },
                  layout: {
                    columns: 6,
                    offset: 3,
                  },
                  defaultValue: 'My default',
                  readOnly: false,
                  customSlot: false,
                  onChangeEvent: {},
                },
              ],
            },
            {
              id: 'f54c92a0-fe7b-49f9-98a1-7605be563b1f',
              fields: [
                {
                  id: 'fe61e2fa-5c7b-4266-b080-ce8e0cee1fe9',
                  model: 'checkbox',
                  type: 'checkbox',
                  label: 'Checkbox',
                  description: '',
                  validation: {},
                  layout: {
                    columns: 12,
                    offset: 0,
                  },
                  defaultValue: false,
                  readOnly: false,
                  customSlot: false,
                  onChangeEvent: {
                    type: 'script',
                    script: ['// My', '// onChange', '// script'],
                  },
                },
              ],
            },
            {
              id: '2d44b1dd-35b4-44aa-b581-e1fa635a38e1',
              fields: [
                {
                  id: '420780c7-3e10-4d65-a349-a6eeaebb36ad',
                  model: 'selectEnumerated',
                  type: 'select',
                  label: 'SelectEnumerated',
                  validation: {
                    required: true,
                  },
                  layout: {
                    columns: 12,
                    offset: 0,
                  },
                  options: [
                    {
                      value: 'val2',
                      label: 'Val2',
                      selectedByDefault: true,
                    },
                    {
                      value: 'v1',
                      label: 'V1',
                    },
                    {
                      value: 'v3',
                      label: 'V3',
                    },
                  ],
                  readOnly: false,
                  customSlot: false,
                  onChangeEvent: {
                    type: 'script',
                    script: [],
                  },
                },
              ],
            },
            {
              id: '857fd82b-b0b4-48a4-b60f-be795be33827',
              fields: [
                {
                  id: 'a8b64346-e39f-4244-b0dd-b2ae3bcd3a5e',
                  model: 'selectObject',
                  type: 'select',
                  label: 'Select Object',
                  validation: {
                    required: false,
                  },
                  layout: {
                    columns: 12,
                    offset: 0,
                  },
                  options: {
                    object: 'user',
                    queryFilter: 'userName eq "test"',
                  },
                  readOnly: true,
                  customSlot: false,
                  onChangeEvent: {
                    type: 'script',
                    script: '',
                  },
                },
              ],
            },
            {
              id: 'e8b2c74f-78d0-4c6c-8836-1fb64bb7ad32',
              fields: [
                {
                  id: 'bb21a952-f986-4d36-87ee-fb0608bd9218',
                  model: 'multiSelectEnumerated',
                  type: 'multiselect',
                  label: 'Multi Select Enumerated',
                  description: 'My description',
                  validation: {
                    required: true,
                  },
                  layout: {
                    columns: 12,
                    offset: 0,
                  },
                  options: [],
                  readOnly: false,
                  customSlot: false,
                  onChangeEvent: {},
                },
              ],
            },
            {
              id: '863f42bd-7892-4649-a8b9-f2e112872656',
              fields: [
                {
                  id: 'edaceb2f-c112-4c7b-8f2f-d636393de062',
                  model: 'multiSelectObject',
                  type: 'multiselect',
                  label: 'Multi Select Object',
                  validation: {
                    required: false,
                  },
                  layout: {
                    columns: 12,
                    offset: 0,
                  },
                  options: {
                    object: 'entitlement',
                    queryFilter: 'id eq "id"',
                  },
                  readOnly: true,
                  customSlot: false,
                  onChangeEvent: {},
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: '119bb47f-440a-453d-a9bb-92295ab71e64',
      fields: [
        {
          id: '21371507-f385-4e16-9689-634302577a78',
          model: 'date',
          type: 'date',
          label: 'Date',
          description: "Today's date",
          validation: {
            required: false,
          },
          layout: {
            columns: 12,
            offset: 0,
          },
          readOnly: false,
          customSlot: false,
          onChangeEvent: {
            type: 'script',
            script: 'console.log("hello")',
          },
        },
      ],
    },
  ],
  events: {
    onLoad: {
      type: 'script',
      script: ['// This', '// is', '// my', '// onLoad', '// script'],
    },
  },
};

export const requestForm1: RequestFormSkeleton = {
  id: '13e5f8d3-0275-48b0-be3f-ec544da78b3b',
  name: 'test_request_form_1',
  type: 'request',
  description: 'This is a test request form',
  categories: {
    applicationType: null,
    objectType: null,
    operation: 'create',
    requestType: RequestTypeTestData.requestType7.id,
  },
  form: EXAMPLE_FORM,
  assignments: [
    {
      formId: '13e5f8d3-0275-48b0-be3f-ec544da78b3b',
      objectId: 'requestType/' + RequestTypeTestData.requestType2.id,
    },
    {
      formId: '13e5f8d3-0275-48b0-be3f-ec544da78b3b',
      objectId: 'requestType/' + RequestTypeTestData.requestType6.id,
    },
  ],
};

export const requestForm2: RequestFormSkeleton = {
  id: '9bf59529-5a61-4a37-9053-fda20df22e26',
  name: 'test_request_form_2',
  type: 'request',
  description: 'This is a test request form',
  categories: {
    applicationType: null,
    objectType: null,
    operation: 'create',
    requestType: RequestTypeTestData.requestType8.id,
  },
  form: EXAMPLE_FORM,
  assignments: [
    {
      formId: '9bf59529-5a61-4a37-9053-fda20df22e26',
      objectId: 'requestType/' + RequestTypeTestData.requestType1.id,
    },
    {
      formId: '71335813-3071-4148-8505-6926318f9afe',
      objectId: 'requestType/' + RequestTypeTestData.requestType9.id,
    },
  ],
};

export const requestForm3: RequestFormSkeleton = {
  id: '099c4fd6-ec45-4024-9cee-a9980ca012e3',
  name: 'test_request_form_3',
  type: 'lcmRequest',
  description: 'This is a test lcm request form',
  categories: {
    applicationType: null,
    objectType: null,
    operation: 'create',
    lcmType: 'user',
  },
  form: {},
  assignments: [
    {
      formId: '099c4fd6-ec45-4024-9cee-a9980ca012e3',
      objectId: 'lcm/user/delete',
    },
  ],
};

export const requestForm4: RequestFormSkeleton = {
  id: '78a3f767-d4e6-4014-9c38-ad6f3b81cb4c',
  name: 'test_request_form_4',
  type: 'applicationRequest',
  description: 'This is a test application request form',
  categories: {
    applicationType: null,
    objectType: 'Group',
    operation: 'create',
  },
  form: {},
  assignments: [],
};

export const requestForm5: RequestFormSkeleton = {
  id: '668de16f-bfc7-4a78-a038-4d23ff99738a',
  name: 'test_request_form_5',
  type: 'request',
  description: 'This is a test request form',
  categories: {
    applicationType: null,
    objectType: null,
    operation: 'create',
  },
  form: EXAMPLE_FORM,
  assignments: [
    {
      formId: '668de16f-bfc7-4a78-a038-4d23ff99738a',
      objectId: 'requestType/' + RequestTypeTestData.requestType5.id,
    },
  ],
};

export const requestForm6: RequestFormSkeleton = {
  id: '1707266d-fd8d-4794-bce1-3cfde2016bca',
  name: 'test_request_form_6',
  type: 'lcmRequest',
  description: 'This is a test lcm request form',
  categories: {
    applicationType: null,
    objectType: null,
    operation: 'create',
    lcmType: 'user',
  },
  form: {},
  assignments: [
    {
      formId: '1707266d-fd8d-4794-bce1-3cfde2016bca',
      objectId: 'lcm/user/update',
    },
    {
      formId: '1707266d-fd8d-4794-bce1-3cfde2016bca',
      objectId: 'lcm/user/create',
    },
  ],
};

const allForms = [
  requestForm1,
  requestForm2,
  requestForm3,
  requestForm4,
  requestForm5,
  requestForm6,
];

// These are used for the orphaned request form assignment tests

export const requestFormAssignment1 = {
  formId: '824e7df2-0fcc-4287-bded-c9c03aa15b1e',
  objectId: 'lcm/user/update',
};

export const requestFormAssignment2 = {
  formId: '37eabcbb-346a-4293-a586-3be721ce5b86',
  objectId: 'application/c2dbb0f6-0f1f-4311-b4f2-1aa3c9c310ec/User/create',
};

export const requestFormAssignment3 = {
  formId: '170374b1-befd-41d7-8943-654c9a9bf007',
  objectId: 'workflow/orphanedWorkflow1/node/approvalTask-75cf4247ba1d',
};

export const requestFormAssignment4 = {
  formId: '1c90e114-c401-452d-a39b-34da4af055de',
  objectId: 'requestType/f343f62a-3c21-4875-95d0-7618b9873497',
};

export const requestFormAssignment5 = {
  formId: '62611c01-2ed6-4840-bc5f-cec27ee2c048',
  objectId: 'lcm/user/create',
};

export const requestFormAssignment6 = {
  formId: 'd2dde1a9-0300-40d0-9bbf-84b52920d6c7',
  objectId: 'application/f02cfe35-9eae-4a16-8f64-95bebb43eaae/Group/create',
};

export const requestFormAssignment7 = {
  formId: '49812865-4b38-4140-93db-1a54980f9631',
  objectId: 'workflow/orphanedWorkflow2/node/fulfillmentTask-67c3b2c12842',
};

export const requestFormAssignment8 = {
  formId: 'd55790e5-eaf8-4ae4-b2cc-84f56e36fdea',
  objectId: 'requestType/842ecde8-ba73-4156-87ba-55a84df4be18',
};

const requestFormAssignments = [
  requestFormAssignment1,
  requestFormAssignment2,
  requestFormAssignment3,
  requestFormAssignment4,
  requestFormAssignment5,
  requestFormAssignment6,
  requestFormAssignment7,
  requestFormAssignment8,
];

export function setup() {
  const ctx = autoSetupPolly(orderedMatchRequestsBy());

  beforeEach(async () => {
    state.setForceUpdate(true);
    if (process.env.FRODO_POLLY_MODE === 'record') {
      setupPollyRecordingContext(ctx, [
        {
          pathToObj: [],
          identifier: 'id',
          testObjs: allForms,
          oldObjIds: oldFormIds,
          namesWhereMultipleRequestsMade: [requestForm6.name],
        },
      ]);
    }
  });
  // in recording mode, setup test data before recording
  beforeAll(async () => {
    if (process.env.FRODO_POLLY_MODE === 'record') {
      // setup requestForm1 - delete if exists, then create
      await stageRequestType(RequestTypeTestData.requestType2, true);
      await stageRequestType(RequestTypeTestData.requestType6, true);
      await stageRequestType(RequestTypeTestData.requestType7, true);
      await stageRequestForm(requestForm1, true);
      // setup requestForm2 - delete if exists
      await stageRequestType(RequestTypeTestData.requestType1);
      await stageRequestType(RequestTypeTestData.requestType8, true);
      await stageRequestType(RequestTypeTestData.requestType9, true);
      await stageRequestForm(requestForm2);
      // setup requestForm3 - delete if exists
      await stageRequestForm(requestForm3);
      // setup requestForm4 - delete if exists, then create
      await stageRequestForm(requestForm4, true);
      // setup requestForm5 - delete if exists, then create
      await stageRequestType(RequestTypeTestData.requestType5, true);
      await stageRequestForm(requestForm5, true);
      // setup requestForm6 - delete if exists, then create
      await stageRequestForm(requestForm6, true);
      // setup orphaned assignments - delete if they exist, then create
      await IgaRequestFormOps.deleteOrphanedRequestFormAssignments({
        state,
      });
      for (const assignment of requestFormAssignments) {
        // Must have an existing request form in order to create an assignment, so create a bare bones one
        const form = {
          id: assignment.formId,
          name: 'test-orphan-form-' + assignment.formId,
          type: 'request',
          form: {},
        } as RequestFormSkeleton;
        await stageRequestForm(form, true);
        assignment.formId = form.id;
        await assignRequestForm({
          formId: assignment.formId,
          objectId: assignment.objectId,
          state,
        });
      }
    }
  });
  // in recording mode, delete test data after recording
  afterAll(async () => {
    if (process.env.FRODO_POLLY_MODE === 'record') {
      for (const form of allForms) {
        await stageRequestForm(form);
      }
      await stageRequestType(RequestTypeTestData.requestType2);
      await stageRequestType(RequestTypeTestData.requestType8);
      await stageRequestType(RequestTypeTestData.requestType9);
      await stageRequestType(RequestTypeTestData.requestType6);
      await stageRequestType(RequestTypeTestData.requestType7);
      await stageRequestType(RequestTypeTestData.requestType1);
      await stageRequestType(RequestTypeTestData.requestType5);
      for (const assignment of requestFormAssignments) {
        await stageRequestForm({
          id: assignment.formId,
        } as RequestFormSkeleton);
      }
      await IgaRequestFormOps.deleteOrphanedRequestFormAssignments({
        state,
      });
    }
  });
}
