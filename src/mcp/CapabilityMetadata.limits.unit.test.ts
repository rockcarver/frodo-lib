/**
 * Run tests
 *
 *        npm run test:only CapabilityMetadata.limits
 *
 * Three descriptors let an agent believe a result that it should not: `resolveUserName` returns the id that it was given
 * when it cannot resolve it, `readManagedObject` and `readManagedObjects` cannot read the managed system object types, and
 * a filter of `queryManagedObjects` or `countManagedObjects` that goes into a relationship array can match nothing without
 * an error (and its negation then matches every object). The notes and parameter descriptions say so, and name the
 * capability to use instead, which must exist and must be offered by the policy that the text names. Unit test: the offline
 * catalog, no recordings, no tenant.
 */
import '../index';
import { getManagedObject } from '../api/ManagedObjectApi';
import { frodo } from '../lib/FrodoLib';
import type { FrodoError } from '../ops/FrodoError';
import { readSubConfigEntity } from '../ops/IdmConfigOps';
import StateImpl from '../shared/State';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type { McpCapabilityPolicyPresetName } from './CapabilityTypes';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const byId = new Map(
  inventory.map((descriptor) => [descriptor.id, descriptor])
);

function descriptor(id: string) {
  const found = byId.get(id);
  if (!found) throw new Error(`no capability ${id}`);
  return found;
}

/** The ids of the capabilities that a policy offers. */
function offeredBy(preset: McpCapabilityPolicyPresetName): Set<string> {
  return new Set(
    applyCapabilityPolicy(inventory, MCP_POLICY_PRESETS[preset]).map(
      (offered) => offered.id
    )
  );
}

const WITHOUT_ADMIN: McpCapabilityPolicyPresetName[] = [
  'read-only',
  'agentic',
  'standard',
];
const ALL_POLICIES: McpCapabilityPolicyPresetName[] = [
  ...WITHOUT_ADMIN,
  'admin',
];

describe('resolveUserName', () => {
  const id = 'idm.managed.resolveUserName';

  test('the notes say that the id comes back for a team member and a service account, and when a regular object cannot be read', () => {
    const notes = descriptor(id).notes;
    expect(notes).toMatch(/does not read the managed system object types/);
    expect(notes).toMatch(
      /team member \(teammember, a tenant admin\) or a service account \(svcacct\) it always returns the id that was given, whatever the credential/
    );
    expect(notes).toMatch(
      /returns the given id, without an error, when a regular object cannot be read \(not found, no permission, wrong type\)/
    );
    expect(notes).toMatch(/must not be taken for a name/);
  });

  test('what the notes say is what the code does: the object api refuses the two types before any request, and the function answers with the id', async () => {
    const state = StateImpl({});
    for (const type of ['teammember', 'svcacct']) {
      await expect(
        getManagedObject({ type, id: 'sample-id', fields: ['userName'], state })
      ).rejects.toThrow(/is a managed system object type/);
      expect(await frodo.idm.managed.resolveUserName(type, 'sample-id')).toBe(
        'sample-id'
      );
    }
  });

  test('the notes name the capability that says whether the object was resolved, and it exists', () => {
    expect(descriptor(id).notes).toContain('idm.managed.resolveIdentity');
    expect(byId.has('idm.managed.resolveIdentity')).toBe(true);
  });

  test.each(ALL_POLICIES)('it is offered by the %s policy', (preset) => {
    expect(offeredBy(preset).has(id)).toBe(true);
  });
});

describe('the managed system object types', () => {
  const readOne = 'idm.managedSystem.readManagedSystemObject';
  const readAll = 'idm.managedSystem.readManagedSystemObjects';

  test.each([
    ['idm.managed.readManagedObject', readOne],
    ['idm.managed.readManagedObjects', readAll],
  ])('the notes of %s name teammember, svcacct and %s', (id, route) => {
    const notes = descriptor(id).notes;
    expect(notes).toContain('teammember');
    expect(notes).toContain('svcacct');
    // the route is cited whole: readManagedSystemObject is the start of readManagedSystemObjects
    expect(notes).toMatch(
      new RegExp(`${route.replace(/\./g, '\\.')}(?![A-Za-z])`)
    );
    expect(notes).toMatch(/policy that allows critical capabilities/);
    expect(notes).toMatch(/admin policy/);
  });

  test.each([readOne, readAll])(
    '%s exists, and only the admin policy offers it',
    (route) => {
      expect(byId.has(route)).toBe(true);
      for (const preset of WITHOUT_ADMIN) {
        expect(offeredBy(preset).has(route)).toBe(false);
      }
      expect(offeredBy('admin').has(route)).toBe(true);
    }
  );

  test('readManagedObjects keeps what the inferred entry gave it: a list of managed objects that every policy without a critical capability offers', () => {
    const readManagedObjects = descriptor('idm.managed.readManagedObjects');
    expect(readManagedObjects.operationType).toBe('list');
    expect(readManagedObjects.riskClass).toBe('low');
    expect(readManagedObjects.mutating).toBe(false);
    for (const preset of ALL_POLICIES) {
      expect(offeredBy(preset).has('idm.managed.readManagedObjects')).toBe(
        true
      );
    }
  });
});

describe('a filter that goes into a relationship array', () => {
  const route = 'idm.managed.queryRelatedManagedObjects';

  test.each([
    'idm.managed.queryManagedObjects',
    'idm.managed.countManagedObjects',
  ])(
    'the notes and the filter parameter of %s say that it can match nothing, and name the route',
    (id) => {
      const found = descriptor(id);
      const filter = found.parameters?.find(
        (parameter) => parameter.name === 'filter'
      );
      for (const text of [found.notes, filter?.description]) {
        expect(text).toContain('roles/_refResourceId');
        expect(text).toMatch(/can match nothing without an error/);
        expect(text).toMatch(/its negation then matches every object/);
        expect(text).toContain(route);
      }
      expect(found.notes).toMatch(
        /roles\/_ref\)/ // the second path of the warning
      );
      expect(found.notes).toMatch(
        /giving the type and the id of the role \(for example type alpha_role, the id of the role, relationship members\), and subtract them from the full list/
      );
    }
  );

  test('the route exists, and the read-only policy offers it', () => {
    expect(byId.has(route)).toBe(true);
    expect(offeredBy('read-only').has(route)).toBe(true);
  });
});

describe('what the schema of a managed object type holds', () => {
  const schemaRoute = 'idm.managed.schema.readManagedObjectSchema';
  const configRoute = 'idm.config.readSubConfigEntity';

  test('the notes of the schema route say that it holds property-level flags and lacks the type-level scripts and notification settings', () => {
    const notes = descriptor(schemaRoute).notes;
    expect(notes).toMatch(/property-level flags such as notify and notifySelf/);
    expect(notes).toMatch(
      /no type-level scripts \(onCreate, onUpdate, postCreate\) and no type-level notification settings/
    );
    expect(notes).toContain(configRoute);
    expect(notes).not.toMatch(/no scripts or notification settings/);
  });

  test('the notes of the config route say that the schema route does not return the type-level scripts and notification settings', () => {
    const notes = descriptor(configRoute).notes;
    expect(notes).toMatch(
      /type-level scripts \(onCreate, onUpdate, postCreate\) and its type-level notification settings, which the schema route does not return/
    );
    expect(notes).toContain(schemaRoute);
    expect(notes).not.toMatch(/which the schema does not\./);
  });
});

/** The descriptors whose notes and parameter descriptions this change wrote or reworded. */
const CHANGED = [
  'idm.managed.resolveUserName',
  'idm.managed.readManagedObject',
  'idm.managed.readManagedObjects',
  'idm.managed.queryManagedObjects',
  'idm.managed.countManagedObjects',
  'idm.config.readConfigEntity',
  'idm.config.readSubConfigEntity',
  'idm.managed.schema.readManagedObjectSchema',
];

/** The notes and the parameter descriptions of a capability, each with the place it was read from. */
function textsOf(id: string): { source: string; text: string }[] {
  const found = descriptor(id);
  return [
    { source: `${id} notes`, text: found.notes ?? '' },
    ...(found.parameters ?? []).map((parameter) => ({
      source: `${id} parameter ${parameter.name}`,
      text: parameter.description ?? '',
    })),
  ];
}

/** The module paths in front of a capability id (`idm.managedSystem`): a text may name one without naming a capability. */
const modulePaths = new Set(
  inventory.map((found) => found.modulePath.join('.'))
);

/**
 * Every capability id that a text names, with or without the `frodo.` in front of it (`idm.<module>.<method>`). A module
 * path that is no id (`the frodo.idm.managedSystem functions`) is not a capability and is left out.
 */
function namedIds(text: string): string[] {
  return (
    text.match(/\b(?:idm|cloud)(?:\.[A-Za-z][A-Za-z0-9]*)+/g) ?? []
  ).filter((token) => byId.has(token) || !modulePaths.has(token));
}

/** What the guards that refuse a managed system object type say, read from the code and not copied. */
async function refusalTexts(): Promise<{ source: string; text: string }[]> {
  const state = StateImpl({});
  const objectApi = await getManagedObject({
    type: 'teammember',
    id: 'sample-id',
    fields: ['userName'],
    state,
  }).catch((error: Error) => error.message);
  const configEntity = await readSubConfigEntity({
    entityId: 'managed',
    name: 'teammember',
    state,
  }).catch((error: FrodoError) => error.originalErrors[0].message);
  return [
    { source: 'the refusal of the object api', text: objectApi as string },
    {
      source: 'the refusal of the config entity',
      text: configEntity as string,
    },
  ];
}

describe('the capability ids that the texts name', () => {
  test('the extraction finds the ids that are known to be named, so that the checks below read something', async () => {
    const named = new Set(
      [...CHANGED.flatMap(textsOf), ...(await refusalTexts())].flatMap(
        ({ text }) => namedIds(text)
      )
    );
    for (const known of [
      'idm.config.readSubConfigEntity',
      'idm.managed.schema.readManagedObjectSchema',
      'idm.managed.resolveIdentity',
      'idm.managed.queryRelatedManagedObjects',
      'idm.managedSystem.readManagedSystemObject',
      'idm.managedSystem.readManagedSystemObjects',
      'idm.managedSystem.schema.readManagedSystemObjectSchema',
    ]) {
      expect(named).toContain(known);
    }
    expect(named.size).toBeGreaterThanOrEqual(10);
  });

  test('every id in the notes, the parameter descriptions and the refusals exists; a critical one is offered by the admin policy only, a read one by the read-only policy', async () => {
    const texts = [...CHANGED.flatMap(textsOf), ...(await refusalTexts())];
    const readOnly = offeredBy('read-only');
    const withoutAdmin = WITHOUT_ADMIN.map(offeredBy);
    const admin = offeredBy('admin');
    const problems: string[] = [];
    for (const { source, text } of texts) {
      for (const id of namedIds(text)) {
        const named = byId.get(id);
        if (!named) {
          problems.push(`${source} names ${id}, which is no capability`);
        } else if (named.riskClass === 'critical') {
          if (
            !admin.has(id) ||
            withoutAdmin.some((offered) => offered.has(id))
          ) {
            problems.push(`${source} names ${id}, which is not admin only`);
          }
        } else if (!named.mutating && !readOnly.has(id)) {
          problems.push(
            `${source} names ${id}, a read that the read-only policy does not offer`
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('the new texts', () => {
  test('use the word capability, and none of the older words for it', () => {
    for (const { text } of CHANGED.flatMap(textsOf)) {
      expect(text).not.toMatch(/\bskills?\b/i);
    }
  });
});
