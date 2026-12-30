/**
 * Run tests
 *
 *        npm run test:only ToolRuntime.semanticTargetArguments
 *
 * A dispatch by `semanticTarget` names the managed object type with a family (`role`, `user`) and leaves the other arguments to
 * `namedArgs`. The runtime fills in the type, and from there the call goes the way of every named call: a call that lacks a
 * required parameter is refused before the library is reached, as a call without a `semanticTarget` is
 * (https://github.com/rockcarver/frodo-lib/issues/1288). This is a regression test: a probe found no gap, and the test keeps
 * it so for every capability that takes a `type`, registry-wide. The method behind each capability is a fake that records its
 * arguments. No tenant, no recordings.
 */
import { frodo } from '../lib/FrodoLib';
import { buildCapabilityInventory } from './CapabilityRegistry';
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime } from './ToolRuntime';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const manifest = buildToolManifest(inventory);
const context = {
  auth: {
    mode: 'state-config' as const,
    config: { deploymentType: 'cloud' as const },
  },
};

/** the managed object types of the tenant; `role` names one of them, `user` names two */
const MANAGED_OBJECT_TYPES = ['alpha_user', 'bravo_user', 'alpha_role'];

type Call = { id: string; args: unknown[] };

/**
 * A Frodo root that has the one function of the capability, which records its call and answers an empty object. The login and
 * the state of the root are plain objects, as the runtime reads them before the call.
 */
function recordingRoot(id: string, calls: Call[]): any {
  const root: Record<string, any> = {
    login: { getTokens: async () => undefined },
    state: {},
  };
  const path = id.split('.');
  let node = root;
  for (const segment of path.slice(0, -1)) {
    node = node[segment] ??= {};
  }
  node[path[path.length - 1]] = async (...args: unknown[]) => {
    calls.push({ id, args });
    return {};
  };
  return root;
}

const READ = ['read', 'list', 'search', 'count'];

/** the capabilities that take a managed object type, with the parameters that a call still has to give */
const takingAType = inventory
  .map((capability) => ({
    capability,
    others: (capability.parameters ?? []).filter(
      (parameter) => parameter.required && parameter.name !== 'type'
    ),
  }))
  .filter(({ capability }) =>
    (capability.parameters ?? []).some((parameter) => parameter.name === 'type')
  );

async function dispatchByFamily(
  id: string,
  namedArgs?: Record<string, unknown>,
  family = 'role'
) {
  const calls: Call[] = [];
  const capability = inventory.find((entry) => entry.id === id)!;
  const runtime = createToolRuntime(manifest, inventory, {} as any, {
    managedObjectTypes: MANAGED_OBJECT_TYPES,
    managedObjectHydrationStatus: 'available',
    resolveFrodoForRequest: () => recordingRoot(id, calls),
  });
  let error: Error | undefined;
  try {
    await runtime.executeTool({
      toolName: READ.includes(capability.operationType)
        ? 'frodo_dispatch_read_only'
        : 'frodo_dispatch',
      arguments: {
        capabilityId: id,
        semanticTarget: { family },
        ...(namedArgs ? { namedArgs } : {}),
      },
      context,
    });
  } catch (caught) {
    error = caught as Error;
  }
  return { error, calls: calls.filter((call) => call.id === id) };
}

describe('a dispatch by semanticTarget without the other required arguments', () => {
  test('the registry has capabilities that take a type and need more', () => {
    expect(
      takingAType.filter(({ others }) => others.length > 0).length
    ).toBeGreaterThan(10);
  });

  test.each(
    takingAType
      .filter(({ others }) => others.length > 0)
      .map(({ capability, others }) => [
        capability.id,
        others.map(({ name }) => name),
      ])
  )('%s: the method is not called without %j', async (id, otherNames) => {
    const { error, calls } = await dispatchByFamily(id as string);

    expect(calls).toEqual([]);
    expect(error).toBeDefined();
    // a capability that resolves the family says what is missing; one that does not support the family, refuses a
    // semanticTarget or takes positional arguments only says so, and either way nothing is called
    expect(error?.message).toMatch(
      new RegExp(
        `missing required named argument\\(s\\): ${(otherNames as string[]).join(', ')}|does not support semantic family|does not accept semanticTarget|requires positionalArgs`
      )
    );
  });

  test('a capability that needs only the type reaches the method with the type that the family resolves to', async () => {
    const id = 'idm.managed.readManagedObjects';
    const { error, calls } = await dispatchByFamily(id);

    expect(error).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0]).toBe('alpha_role');
  });

  test('the same capability with a second required argument given reaches the method with both', async () => {
    const id = 'idm.managed.readManagedObject';
    const { error, calls } = await dispatchByFamily(id, { id: 'r1' });

    expect(error).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].args.slice(0, 2)).toEqual(['alpha_role', 'r1']);
  });

  test('a family that names two types is refused before the method is called, and the message says how many', async () => {
    // `user` matches alpha_user and bravo_user, and the capability takes exactly one type
    const { error, calls } = await dispatchByFamily(
      'idm.managed.readManagedObject',
      { id: 'r1' },
      'user'
    );

    expect(calls).toEqual([]);
    expect(error?.message).toContain('matched 2 managed-object types');
    expect(error?.message).toContain('alpha_user');
    expect(error?.message).toContain('bravo_user');
  });

  test('no capability that takes a type is called with a required parameter missing, whatever else the call gives', async () => {
    const reached: string[] = [];
    for (const { capability, others } of takingAType) {
      // gives the first required argument that the capability has besides its type, and leaves out the rest
      const given = others.slice(0, 1);
      const namedArgs = Object.fromEntries(
        given.map(({ name }) => [name, 'x1'])
      );
      const { calls } = await dispatchByFamily(capability.id, namedArgs);
      for (const call of calls) {
        const missing = (capability.parameters ?? [])
          .filter(
            (parameter) =>
              parameter.required &&
              call.args[parameter.position ?? -1] === undefined
          )
          .map(({ name }) => name);
        if (missing.length > 0) {
          reached.push(
            `${capability.id}: called without ${missing.join(', ')}`
          );
        }
      }
    }
    expect(reached).toEqual([]);
  });
});
