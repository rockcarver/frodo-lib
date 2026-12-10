/**
 * Run tests
 *
 *        npm run test:only CapabilityMetadata.largeResultHint
 *
 * A capability whose result can be large for inline agent use carries a `largeResultHint`: one sentence on how to narrow the
 * request, which the runtime writes into `metadata.result.warning` in place of its generic text (that text names `scope` and
 * `deps=false`, which hardly any capability has). A hint is only worth its place when the caller can follow it, so this test
 * walks the inventory and fails for a hint that names a parameter that its capability lacks, a capability that does not exist
 * or that a policy which offers the capability does not offer, and for a hint that is not one plain sentence. This is the
 * library half of "no stub text names a parameter that the capability lacks"
 * (https://github.com/rockcarver/frodo-cli/issues/1661). Unit test: the offline catalog, no recordings, no tenant.
 */
import '../index';
import { frodo } from '../lib/FrodoLib';
import { CAPABILITY_META } from './CapabilityMetadata';
import { applyCapabilityPolicy, MCP_POLICY_PRESETS } from './CapabilityPolicy';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type {
  McpCapabilityDescriptor,
  McpCapabilityPolicyPresetName,
} from './CapabilityTypes';

const inventory = buildCapabilityInventory(frodo, { includeUtils: false });
const byId = new Map(
  inventory.map((descriptor) => [descriptor.id, descriptor])
);
const withHint = inventory.filter((descriptor) => descriptor.largeResultHint);

const PRESETS: McpCapabilityPolicyPresetName[] = [
  'read-only',
  'agentic',
  'standard',
  'admin',
];
const offeredBy = new Map(
  PRESETS.map((preset) => [
    preset,
    new Set(
      applyCapabilityPolicy(inventory, MCP_POLICY_PRESETS[preset]).map(
        (offered) => offered.id
      )
    ),
  ])
);

/**
 * What is wrong with a hint, in words. A name in backticks that holds a dot is a capability id; any other name in backticks
 * is a parameter of the capability, or of the capability that the sentence named last.
 */
function problemsOf(
  capability: Pick<McpCapabilityDescriptor, 'id' | 'parameters'>,
  hint: string,
  known: Map<string, Pick<McpCapabilityDescriptor, 'id' | 'parameters'>> = byId
): string[] {
  const problems: string[] = [];
  const namesOf = (
    c: Pick<McpCapabilityDescriptor, 'parameters'> | undefined
  ) => (c?.parameters ?? []).map((parameter) => parameter.name);
  let named: string[] = [];
  for (const [, name] of hint.matchAll(/`([^`]*)`/g)) {
    if (name.includes('.')) {
      const other = known.get(name);
      if (!other) {
        problems.push(`names the capability ${name}, which does not exist`);
      }
      named = namesOf(other);
    } else if (![...namesOf(capability), ...named].includes(name)) {
      problems.push(
        `names the parameter ${name}, which neither ${capability.id} nor the capability named before it has`
      );
    }
  }
  return problems;
}

/** The ids of the capabilities that a hint names. */
function namedCapabilities(hint: string): string[] {
  return [...hint.matchAll(/`([^`]*\.[^`]*)`/g)].map((match) => match[1]);
}

describe('the hints of the inventory', () => {
  test('some capabilities have one', () => {
    expect(withHint.length).toBeGreaterThan(0);
  });

  test('a hint is set on the exact id of a capability, never on a module prefix', () => {
    const keys = Object.entries(CAPABILITY_META)
      .filter(([, meta]) => meta.largeResultHint !== undefined)
      .map(([key]) => key);
    expect(keys.length).toBe(withHint.length);
    for (const key of keys) {
      expect(byId.has(key)).toBe(true);
    }
  });

  test('the descriptor of a capability carries the hint of its entry', () => {
    for (const descriptor of withHint) {
      expect(descriptor.largeResultHint).toBe(
        CAPABILITY_META[descriptor.id].largeResultHint
      );
    }
  });

  test.each(withHint.map((descriptor) => [descriptor.id, descriptor]))(
    '%s: the hint names no parameter that the capability lacks and no capability that does not exist',
    (_id, descriptor) => {
      expect(problemsOf(descriptor, descriptor.largeResultHint!)).toEqual([]);
    }
  );

  test.each(withHint.map((descriptor) => [descriptor.id, descriptor]))(
    '%s: every policy that offers the capability offers the capabilities that the hint names',
    (_id, descriptor) => {
      const named = namedCapabilities(descriptor.largeResultHint!);
      for (const preset of PRESETS) {
        const offered = offeredBy.get(preset)!;
        if (!offered.has(descriptor.id)) continue;
        for (const id of named) {
          expect({ preset, id, offered: offered.has(id) }).toEqual({
            preset,
            id,
            offered: true,
          });
        }
      }
    }
  );

  test.each(withHint.map((descriptor) => [descriptor.id, descriptor]))(
    '%s: the hint is one plain sentence that stands alone',
    (_id, descriptor) => {
      const hint = descriptor.largeResultHint!;
      expect(hint).not.toMatch(/\n/);
      expect(hint.length).toBeLessThanOrEqual(320);
      expect(hint).toMatch(/^[A-Z]/);
      expect(hint).toMatch(/\.$/);
      expect(hint.match(/\.\s/g)).toBeNull();
      // it names no option or command of a command line, and no tool of the server
      expect(hint).not.toMatch(/--[a-z]|frodo_|\bfrodo\b/);
      expect(hint).not.toMatch(/\b(skill|skills|kind)\b/i);
      // what the generic text names and the capability does not have
      expect(hint).not.toMatch(/deps=false|\bscope\b/);
    }
  );
});

describe('the check of a hint', () => {
  const readConfigEntity = byId.get('idm.config.readConfigEntity')!;
  const good =
    'Read one part with `idm.config.readSubConfigEntity`, giving `entityId` and `name`.';

  test('a hint that names its own parameters and the parameters of the capability that it names last is accepted', () => {
    expect(problemsOf(readConfigEntity, good)).toEqual([]);
    expect(
      problemsOf(readConfigEntity, 'Pass `entityId`, then read on.')
    ).toEqual([]);
  });

  test('a parameter that the capability lacks is a problem', () => {
    expect(
      problemsOf(readConfigEntity, 'Narrow the request with `pageSize`.')
    ).toEqual([
      'names the parameter pageSize, which neither idm.config.readConfigEntity nor the capability named before it has',
    ]);
    expect(problemsOf(readConfigEntity, 'Use `scope`.')).toHaveLength(1);
  });

  test('a parameter of another capability that the sentence has not named yet is a problem', () => {
    expect(
      problemsOf(
        readConfigEntity,
        'Give `name`, then read one part with `idm.config.readSubConfigEntity`.'
      )
    ).toHaveLength(1);
  });

  test('a capability that does not exist is a problem, and so is a parameter that follows it', () => {
    expect(
      problemsOf(
        readConfigEntity,
        'Read one part with `idm.config.readNothing` and its `name`.'
      )
    ).toEqual([
      'names the capability idm.config.readNothing, which does not exist',
      'names the parameter name, which neither idm.config.readConfigEntity nor the capability named before it has',
    ]);
  });

  test('a value in double quotes is not checked', () => {
    expect(
      problemsOf(readConfigEntity, 'Set `entityId` to "managed".')
    ).toEqual([]);
  });
});
