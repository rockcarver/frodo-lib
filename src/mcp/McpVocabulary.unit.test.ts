/**
 * Run tests
 *
 *        npm run test:only McpVocabulary
 *
 * Guards the vocabulary of the library's MCP surface. A capability is an entry of the library's catalog, named by a dotted
 * capabilityId, and it is run through a tool; a skill is only an agent skill, a folder with a SKILL.md. The words are fixed by
 * https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md
 * (a capability is an entry of the catalog, a tool is an MCP tool, a skill is a folder with a SKILL.md).
 *
 * The scanner finds the word "skill" in any text and lets the phrases of the allow list through. These tests run it over
 * everything that a client of the MCP surface can read: the tools of the manifest under every policy preset, the answers of the
 * five tools (also the refusals), every note, parameter description and alias of every capability, and the source text of the
 * module itself, comments included. The old names are refused, and no alias or hint names them. Unit test: no recordings, no
 * tenant, a fake root.
 */
import fs from 'node:fs';
import path from 'node:path';
import { jest } from '@jest/globals';
import { frodo } from '../lib/FrodoLib';
import { buildCapabilityInventory } from './CapabilityRegistry';
import type { McpCapabilityPolicyPresetName } from './CapabilityTypes';
import { buildToolManifest } from './ToolManifest';
import { createToolRuntime, type McpToolExecutionRequest } from './ToolRuntime';

/**
 * The phrases that may contain the letters "skill": an agent skill is a folder with a SKILL.md, and the protocol of skills over
 * MCP names its resources and methods in these words. A phrase counts only as a whole: "agent skillId" is not "agent skill".
 * The list is one constant so that a later change (the MCP server that serves agent skills) widens it narrowly, by a new phrase.
 */
export const SKILL_WORDING_ALLOW_LIST: readonly string[] = [
  'SKILL.md',
  'skill://',
  'skills/list',
  'skills/get',
  'agent skill',
  'agent skills',
  'Skills over MCP',
];

const WORD = /[A-Za-z0-9_]/;

/** The allow list as one regular expression: a phrase must not continue into or start inside a longer word. */
const ALLOWED = new RegExp(
  SKILL_WORDING_ALLOW_LIST.map((phrase) => {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const before = WORD.test(phrase[0]) ? '(?<![A-Za-z0-9_])' : '';
    const after = WORD.test(phrase[phrase.length - 1])
      ? '(?![A-Za-z0-9_])'
      : '';
    return `${before}${escaped}${after}`;
  }).join('|'),
  'g'
);

/**
 * Finds the word "skill" in a text, in any case and as part of any identifier, once the allowed phrases are taken out.
 *
 * @param text Any text: a description, a note, an answer, the source of a module.
 * @returns A few characters around each place that is left, in the order of the text; empty when the text is clean.
 */
export function findSkillWording(text: string): string[] {
  const rest = text.replace(ALLOWED, (phrase) => ' '.repeat(phrase.length));
  const found: string[] = [];
  for (const match of rest.matchAll(/skill/gi)) {
    const at = match.index ?? 0;
    found.push(
      text
        .slice(Math.max(0, at - 24), at + 32)
        .replace(/\s+/g, ' ')
        .trim()
    );
  }
  return found;
}

/** Every key and every string of a value, nested as deep as it goes. */
function textsOf(value: unknown, seen = new Set<object>()): string[] {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  if (seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value)) return value.flatMap((item) => textsOf(item, seen));
  return Object.entries(value).flatMap(([key, inner]) => [
    key,
    ...textsOf(inner, seen),
  ]);
}

/** The places of a value that carry the word, each with the label of the surface. */
function wordingIn(label: string, value: unknown): string[] {
  return textsOf(value).flatMap((text) =>
    findSkillWording(text).map((place) => `${label}: ${place}`)
  );
}

/** The sentence that says what a capability is. The find tool and the describe tool carry it word for word. */
const DEFINITION =
  'A capability is one operation of the Frodo library, named by a dotted capabilityId such as authn.journey.readJourney; it is not one of the protocol capabilities that client and server exchange when they connect.';

const PRESETS: McpCapabilityPolicyPresetName[] = [
  'read-only',
  'agentic',
  'standard',
  'admin',
];

describe('findSkillWording', () => {
  test.each([
    'a folder with a SKILL.md',
    'the resource skill://frodo/overview',
    'the methods skills/list and skills/get',
    'an agent skill',
    'two agent skills',
    'Skills over MCP',
    'no such word here',
    '',
  ])('lets "%s" through', (text) => {
    expect(findSkillWording(text)).toEqual([]);
  });

  test.each([
    'skillId',
    'skillIdPrefix',
    'skills',
    'this skill',
    'Skill',
    'SKILLS',
    'frodo_find_skills',
    'frodo_describe_skill',
    'noiseSkill1',
    'agent skillId',
    'reagent skill',
    'skill.md',
    'skills/listing',
    'Skills over mcp',
  ])('finds the word in "%s"', (text) => {
    expect(findSkillWording(text)).not.toEqual([]);
  });

  test('finds the word beside an allowed phrase, and every place of it', () => {
    const found = findSkillWording(
      'an agent skill is not this skill, and a SKILL.md is not a skillId'
    );
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('this skill');
    expect(found[1]).toContain('skillId');
  });

  test('every phrase of the allow list is let through, and none of them hides the word next to it', () => {
    for (const phrase of SKILL_WORDING_ALLOW_LIST) {
      expect(findSkillWording(phrase)).toEqual([]);
      expect(findSkillWording(`${phrase} and a skill`)).toHaveLength(1);
    }
  });
});

describe('the tools of the manifest', () => {
  test.each(PRESETS)(
    'say nothing about skills under the %s policy',
    (preset) => {
      const service = frodo.mcp.createService({
        profileName: 'all',
        policyPreset: preset,
        runtimeOptions: { resolveFrodoForRequest: () => ({}) as never },
      });

      expect(wordingIn(`${preset} manifest`, service.manifest)).toEqual([]);
      expect(wordingIn(`${preset} tools`, service.listTools())).toEqual([]);
    }
  );

  test.each(PRESETS)(
    'carry the definition of a capability in the find tool and in the describe tool under the %s policy',
    (preset) => {
      const service = frodo.mcp.createService({
        profileName: 'all',
        policyPreset: preset,
        runtimeOptions: { resolveFrodoForRequest: () => ({}) as never },
      });
      const tool = (name: string) =>
        service.listTools().find((candidate) => candidate.name === name);

      expect(tool('frodo_find_capabilities')?.description).toContain(
        DEFINITION
      );
      expect(tool('frodo_describe_capability')?.description).toContain(
        DEFINITION
      );
    }
  );
});

describe('the capabilities', () => {
  const fullInventory = buildCapabilityInventory(frodo, { includeUtils: true });

  test('there is a catalog to read, and every note, parameter description and alias in it is free of the word', () => {
    expect(fullInventory.length).toBeGreaterThan(500);
    const found = fullInventory.flatMap((descriptor) =>
      wordingIn(descriptor.id, {
        notes: descriptor.notes,
        parameters: descriptor.parameters?.map(
          (parameter) => parameter.description
        ),
        semanticAliases: descriptor.semanticAliases,
        largeResultHint: descriptor.largeResultHint,
      })
    );
    expect(found).toEqual([]);
  });

  test('the descriptors as a whole are free of the word (names, ids, paths, schemas, examples)', () => {
    const found = fullInventory.flatMap((descriptor) =>
      wordingIn(descriptor.id, descriptor)
    );
    expect(found).toEqual([]);
  });
});

/** The runtime of the five tools over the real catalog of the idm and authn domains, with a fake root that never leaves the process. */
const context = {
  auth: { mode: 'state-config', config: { deploymentType: 'cloud' } },
} as McpToolExecutionRequest['context'];
const managedObjectTypes = ['alpha_user', 'bravo_user', 'alpha_role'];
const inventory = buildCapabilityInventory(frodo, {
  includeTopLevelDomains: ['authn', 'idm'],
  includeUtils: false,
});
const root = {
  login: { getTokens: jest.fn(async () => undefined) },
  idm: {
    managed: {
      readManagedObjects: jest.fn(async () => [{ _id: 'u1' }]),
      createManagedObject: jest.fn(async () => ({ _id: 'u2' })),
    },
  },
};
const runtime = createToolRuntime(
  buildToolManifest(inventory, { managedObjectTypes }),
  inventory,
  frodo,
  {
    managedObjectTypes,
    managedObjectHydrationStatus: 'available',
    resolveFrodoForRequest: () => root as never,
  }
);

/** What the caller sees: the answer, or the message of the refusal. */
async function seen(
  toolName: string,
  args?: Record<string, unknown>
): Promise<{ answer?: unknown; refused?: string }> {
  try {
    return {
      answer: await runtime.executeTool({
        toolName,
        arguments: args as McpToolExecutionRequest['arguments'],
        context,
      }),
    };
  } catch (error) {
    return { refused: (error as Error).message };
  }
}

describe('the answers of the tools', () => {
  test.each([
    ['the summary of discover', 'frodo_discover', undefined],
    ['the catalog of discover', 'frodo_discover', { detail: 'catalog' }],
    [
      'find, with the recommended dispatch run',
      'frodo_find_capabilities',
      {
        query: 'list alpha_user',
        capabilityIdPrefix: 'idm.managed.readManagedObjects',
        executeRecommended: true,
      },
    ],
    [
      'find, with the recommended dispatch only named',
      'frodo_find_capabilities',
      { query: 'list alpha_user', executeRecommended: false, limit: 5 },
    ],
    [
      'find, with filters that match nothing',
      'frodo_find_capabilities',
      { domain: 'nothing', capabilityIdPrefix: 'nothing' },
    ],
    [
      'describe, of a list capability',
      'frodo_describe_capability',
      { capabilityId: 'idm.managed.readManagedObjects' },
    ],
    [
      'describe, of a mutating capability',
      'frodo_describe_capability',
      { capabilityId: 'idm.managed.createManagedObject' },
    ],
    [
      'the read-only dispatch of a capability',
      'frodo_dispatch_read_only',
      {
        capabilityId: 'idm.managed.readManagedObjects',
        namedArgs: { type: 'alpha_user' },
      },
    ],
    [
      'the dispatch of a mutating capability',
      'frodo_dispatch',
      {
        capabilityId: 'idm.managed.createManagedObject',
        namedArgs: { type: 'alpha_user', moData: { userName: 'x' } },
      },
    ],
  ])(
    '%s is an answer, and says nothing about skills',
    async (label, toolName, args) => {
      const { answer, refused } = await seen(toolName, args);

      expect(refused).toBeUndefined();
      expect(answer).toHaveProperty('toolName', toolName);
      expect(wordingIn(label, answer)).toEqual([]);
    }
  );

  test.each([
    [
      'find with a limit of zero',
      'frodo_find_capabilities',
      { limit: 0 },
      'requires limit to be a positive integer',
    ],
    [
      'find with an empty objectFamily',
      'frodo_find_capabilities',
      { objectFamily: '' },
      'requires objectFamily to be a non-empty string',
    ],
    [
      'describe without an id',
      'frodo_describe_capability',
      {},
      "'frodo_describe_capability' requires capabilityId.",
    ],
    [
      'describe with an id that is not a string',
      'frodo_describe_capability',
      { capabilityId: 7 },
      'requires capabilityId to be a string',
    ],
    [
      'describe of an id that is not there',
      'frodo_describe_capability',
      { capabilityId: 'nothing.at.all' },
      "unknown capabilityId 'nothing.at.all'. Use 'frodo_find_capabilities' first.",
    ],
    [
      'dispatch without an id or a selector',
      'frodo_dispatch',
      {},
      'dispatch tools require capabilityId or the selector tuple',
    ],
    [
      'read-only dispatch without an id or a selector',
      'frodo_dispatch_read_only',
      {},
      'dispatch tools require capabilityId or the selector tuple',
    ],
    [
      'dispatch with an id that is not a string',
      'frodo_dispatch',
      { capabilityId: 7 },
      'dispatch tools require capabilityId to be a string when provided',
    ],
    [
      'dispatch of an id that is not there',
      'frodo_dispatch_read_only',
      { capabilityId: 'nothing.at.all' },
      "unknown capabilityId 'nothing.at.all'",
    ],
    [
      'read-only dispatch of a mutating capability',
      'frodo_dispatch_read_only',
      { capabilityId: 'idm.managed.createManagedObject' },
      'cannot execute',
    ],
    [
      'dispatch of a read capability',
      'frodo_dispatch',
      { capabilityId: 'idm.managed.readManagedObjects' },
      'is for mutating operations',
    ],
    [
      'dispatch of a capability that takes named arguments only, with positional ones',
      'frodo_dispatch_read_only',
      {
        capabilityId: 'idm.managed.countManagedObjects',
        positionalArgs: ['alpha_user'],
      },
      'Use frodo_describe_capability for the exact parameter contract',
    ],
    [
      'dispatch of a capability that needs arguments, with none',
      'frodo_dispatch_read_only',
      { capabilityId: 'idm.managed.readManagedObjects' },
      'requires arguments. Allowed parameters: type (string, required)',
    ],
    [
      'a tool that is not there',
      'frodo_nothing',
      {},
      "unknown tool 'frodo_nothing'",
    ],
  ])(
    'the refusal of %s is for its own reason, and says nothing about skills',
    async (label, toolName, args, reason) => {
      const { answer, refused } = await seen(toolName, args);

      expect(answer).toBeUndefined();
      expect(refused).toContain(reason);
      expect(wordingIn(label, refused)).toEqual([]);
    }
  );

  test('the guidance of a find that matched nothing names the capability filters', async () => {
    const { answer } = await seen('frodo_find_capabilities', {
      domain: 'nothing',
      capabilityIdPrefix: 'nothing',
    });

    expect((answer as { data: { guidance?: string } }).data.guidance).toContain(
      'domain, objectType, and capabilityIdPrefix'
    );
  });
});

/** The ids that a find returned, best first. */
function idsOf(answer: unknown): string[] {
  return (
    answer as { data: { capabilities: { capabilityId: string }[] } }
  ).data.capabilities.map((entry) => entry.capabilityId);
}

describe('the answers carry the new names and only the new names', () => {
  test('discover counts capabilities and names the four tools that come next', async () => {
    const { answer } = await seen('frodo_discover');
    const data = (answer as { data: Record<string, unknown> }).data;

    expect(data.capabilityCount).toBe(inventory.length);
    expect(data).not.toHaveProperty('skillCount');
    expect(data.nextSteps).toEqual([
      'frodo_find_capabilities',
      'frodo_describe_capability',
      'frodo_dispatch_read_only',
      'frodo_dispatch',
    ]);
    expect(data.guidance).toContain('Call frodo_find_capabilities once');
  });

  test('find returns capabilities, each with its capabilityId, and no skills', async () => {
    const { answer } = await seen('frodo_find_capabilities', {
      query: 'list alpha_user',
      executeRecommended: false,
      limit: 5,
    });
    const data = (answer as { data: Record<string, unknown> }).data;

    expect(data).not.toHaveProperty('skills');
    expect(idsOf(answer)).toContain('idm.managed.readManagedObjects');
    for (const entry of data.capabilities as Record<string, unknown>[]) {
      expect(entry).toHaveProperty('capabilityId');
      expect(entry).not.toHaveProperty('skillId');
    }
  });

  test('the recommended dispatch of a find is accepted back by the read-only dispatch tool', async () => {
    root.idm.managed.readManagedObjects.mockClear();
    const { answer } = await seen('frodo_find_capabilities', {
      query: 'list alpha_user',
      capabilityIdPrefix: 'idm.managed.readManagedObjects',
      executeRecommended: false,
    });
    const recommended = (
      answer as {
        data: {
          recommendedDispatch?: {
            toolName: string;
            arguments: Record<string, unknown>;
          };
        };
      }
    ).data.recommendedDispatch;

    expect(recommended).toEqual({
      toolName: 'frodo_dispatch_read_only',
      arguments: {
        capabilityId: 'idm.managed.readManagedObjects',
        namedArgs: { type: 'alpha_user' },
      },
    });

    const run = await seen(recommended!.toolName, recommended!.arguments);

    expect(run.refused).toBeUndefined();
    expect((run.answer as { data: unknown }).data).toEqual([{ _id: 'u1' }]);
    expect(root.idm.managed.readManagedObjects).toHaveBeenCalledWith(
      'alpha_user',
      undefined
    );
  });

  test('a find with a capabilityIdPrefix returns the capability of that id and the capabilities below it, and nothing else', async () => {
    const below = await seen('frodo_find_capabilities', {
      capabilityIdPrefix: 'idm.managed.schema',
      limit: 100,
      executeRecommended: false,
    });
    const exact = await seen('frodo_find_capabilities', {
      capabilityIdPrefix: 'idm.managed.readManagedObjects',
      limit: 100,
      executeRecommended: false,
    });
    const partial = await seen('frodo_find_capabilities', {
      capabilityIdPrefix: 'idm.managed.sch',
      limit: 100,
      executeRecommended: false,
    });

    const belowIds = idsOf(below.answer);
    expect(belowIds.length).toBeGreaterThan(1);
    expect(belowIds.every((id) => id.startsWith('idm.managed.schema.'))).toBe(
      true
    );
    expect(idsOf(exact.answer)).toEqual(['idm.managed.readManagedObjects']);
    expect(idsOf(partial.answer)).toEqual([]);
  });
});

describe('the old names are refused, and no message names a way back', () => {
  test.each(['frodo_find_skills', 'frodo_describe_skill'])(
    'the tool %s is an unknown tool',
    async (toolName) => {
      const { answer, refused } = await seen(toolName, {
        skillId: 'idm.managed.readManagedObjects',
      });

      expect(answer).toBeUndefined();
      expect(refused).toBe(`MCP runtime error: unknown tool '${toolName}'.`);
    }
  );

  test('describe with only a skillId asks for a capabilityId', async () => {
    const { answer, refused } = await seen('frodo_describe_capability', {
      skillId: 'idm.managed.readManagedObjects',
    });

    expect(answer).toBeUndefined();
    expect(refused).toBe(
      "MCP runtime error: 'frodo_describe_capability' requires capabilityId."
    );
  });

  test.each(['frodo_dispatch_read_only', 'frodo_dispatch'])(
    '%s with only a skillId asks for a capabilityId or the selector tuple',
    async (toolName) => {
      const { answer, refused } = await seen(toolName, {
        skillId: 'idm.managed.readManagedObjects',
        namedArgs: { type: 'alpha_user' },
      });

      expect(answer).toBeUndefined();
      expect(refused).toBe(
        'MCP runtime error: dispatch tools require capabilityId or the selector tuple { operationType, domain, objectType }.'
      );
    }
  );

  test('a skillId beside a selector tuple is not read: the selector decides', async () => {
    root.idm.managed.createManagedObject.mockClear();
    root.idm.managed.readManagedObjects.mockClear();

    const { answer, refused } = await seen('frodo_dispatch_read_only', {
      skillId: 'idm.managed.createManagedObject',
      operationType: 'list',
      domain: 'idm',
      objectType: 'ManagedObject',
      namedArgs: { type: 'alpha_user' },
    });

    expect(refused).toBeUndefined();
    expect((answer as { descriptorId: string }).descriptorId).toBe(
      'idm.managed.readManagedObjects'
    );
    expect(root.idm.managed.createManagedObject).not.toHaveBeenCalled();
  });

  test('a find with the old skillIdPrefix is not stopped and does not filter: the key is ignored without a word', async () => {
    const plain = await seen('frodo_find_capabilities', {
      query: 'list alpha_user',
      executeRecommended: false,
      limit: 5,
    });
    const old = await seen('frodo_find_capabilities', {
      query: 'list alpha_user',
      skillIdPrefix: 'nothing.at.all',
      executeRecommended: false,
      limit: 5,
    });

    expect(old.refused).toBeUndefined();
    expect(old.answer).toEqual(plain.answer);
    expect(wordingIn('find with skillIdPrefix', old.answer)).toEqual([]);
  });
});

describe('the source of the module', () => {
  const folder = path.join(process.cwd(), 'src', 'mcp');
  const sources = fs
    .readdirSync(folder)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .sort();

  test('there are sources to read', () => {
    expect(sources).toEqual(
      expect.arrayContaining([
        'CapabilityMetadata.ts',
        'ToolManifest.ts',
        'ToolRuntime.ts',
      ])
    );
  });

  test.each(sources)(
    '%s says nothing about skills, in code or in comments',
    (name) => {
      const lines = fs
        .readFileSync(path.join(folder, name), 'utf8')
        .split('\n');
      const found = lines.flatMap((line, index) =>
        findSkillWording(line).map((place) => `${name}:${index + 1}: ${place}`)
      );
      expect(found).toEqual([]);
    }
  );
});
