/**
 * Run tests
 *
 *        npm run test:only CapabilityMetadata.largeResultHint
 *
 * A capability whose result can be large for inline agent use carries a `largeResultHint`: one sentence on how to narrow the
 * request, which the runtime writes into `metadata.result.warning` in place of its generic text (that text names `scope` and
 * `deps=false`, which hardly any capability has). A hint is only worth its place when the caller can follow it, so this test
 * walks the inventory and fails for a hint that names a parameter that its capability lacks, a capability that does not exist
 * or that a policy which offers the capability does not offer, for a hint that is not one plain sentence, and for a hint that
 * puts in double quotes an option key that its options type lacks or asks for an option to be set to the value that the call
 * has without it (following such a hint repeats the same large call). This is the library half of "no stub text names a
 * parameter that the capability lacks"
 * (https://github.com/rockcarver/frodo-cli/issues/1661). Unit test: the offline catalog, no recordings, no tenant.
 */
import '../index';
import { frodo } from '../lib/FrodoLib';
import type { WorkflowExportOptions } from '../ops/cloud/iga/IgaWorkflowOps';
import type { FullExportOptions } from '../ops/ConfigOps';
import type { ConfigEntityExportOptions } from '../ops/IdmConfigOps';
import type { OAuth2ClientExportOptions } from '../ops/OAuth2ClientOps';
import type { Saml2EntitiesExportOptions } from '../ops/Saml2Ops';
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

/**
 * What a hint puts in double quotes: the keys of the `options` that it asks the caller to pass, each with the value that it asks
 * for, and the values (an id, a name) that are not options. The keys are typed with the options type of the capability, so a
 * key that the type lacks does not compile.
 */
type QuotedWords = {
  options?: Record<string, unknown>;
  values?: string[];
};

function quoted<Options>(words: {
  options?: Partial<Options>;
  values?: string[];
}): QuotedWords {
  return words as QuotedWords;
}

/** Every word that a hint with an entry here puts in double quotes. A hint without an entry puts none. */
const QUOTED_IN_HINTS: Record<string, QuotedWords> = {
  'cloud.iga.workflow.exportWorkflows': quoted<WorkflowExportOptions>({
    options: { deps: false },
  }),
  'oauth2oidc.client.exportOAuth2Clients': quoted<OAuth2ClientExportOptions>({
    options: { deps: false },
  }),
  'saml2.entityProvider.exportSaml2Providers':
    quoted<Saml2EntitiesExportOptions>({ options: { deps: false } }),
  'idm.config.exportConfigEntities': quoted<ConfigEntityExportOptions>({
    options: { entitiesToExport: ['managed'] },
  }),
  'config.exportFullConfiguration': quoted<FullExportOptions>({
    options: {
      onlyRealm: true,
      onlyGlobal: true,
      includeStatic: false,
      includeDynamic: false,
    },
  }),
  'idm.config.readConfigEntity': { values: ['managed', 'alpha_user'] },
};

/** The words that a hint puts in double quotes. */
function quotedWordsOf(hint: string): string[] {
  return [...hint.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

/**
 * What is wrong with the double-quoted words of a hint, in words: a word that nothing accounts for, an entry that the hint
 * lacks, and a true or false that the hint says an option is set to when the entry says the other.
 */
function quotedWordProblems(
  hint: string,
  accounted: QuotedWords | undefined
): string[] {
  const options = accounted?.options ?? {};
  const known = [...Object.keys(options), ...(accounted?.values ?? [])];
  const words = quotedWordsOf(hint);
  const problems = [
    ...words
      .filter((word) => !known.includes(word))
      .map(
        (word) => `puts "${word}" in double quotes, which nothing accounts for`
      ),
    ...known
      .filter((word) => !words.includes(word))
      .map((word) => `no longer puts "${word}" in double quotes`),
  ];
  for (const [key, value] of Object.entries(options)) {
    if (typeof value !== 'boolean' || !words.includes(key)) continue;
    const said = /set to (true|false)\b/.exec(
      hint.slice(hint.indexOf(`"${key}"`))
    )?.[1];
    if (said !== String(value)) {
      problems.push(`does not say that "${key}" is set to ${value}`);
    }
  }
  return problems;
}

/** The value that a literal in the text of a default parameter has. */
function parseLiteral(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'undefined') return undefined;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const string = /^(['"])(.*)\1$/.exec(trimmed);
  return string ? string[2] : trimmed;
}

/**
 * The options that a call of the capability has when the caller passes none: what the runtime passes (the default of the
 * parameter `options` in the descriptor) or, when it passes nothing, the default of the parameter in the method of the facade,
 * read from the text of the method. It fails for a method whose default it cannot read, so that a new way of writing the default
 * is noticed.
 */
function optionDefaultsOf(
  descriptor: Pick<
    McpCapabilityDescriptor,
    'id' | 'parameters' | 'modulePath' | 'methodName'
  >
): Record<string, unknown> {
  const passed = descriptor.parameters?.find(
    (parameter) => parameter.name === 'options'
  )?.defaultValue;
  if (passed && typeof passed === 'object') {
    return passed as Record<string, unknown>;
  }
  let owner: any = frodo;
  for (const name of descriptor.modulePath) owner = owner[name];
  const text = String(owner[descriptor.methodName]);
  const literal = /\boptions\s*=\s*\{([^{}]*)\}/.exec(text);
  if (!literal) {
    throw new Error(
      `cannot read the default of options from the facade method of ${descriptor.id}`
    );
  }
  const defaults: Record<string, unknown> = {};
  for (const entry of literal[1].split(',')) {
    const colon = entry.indexOf(':');
    if (colon > 0) {
      defaults[entry.slice(0, colon).trim()] = parseLiteral(
        entry.slice(colon + 1)
      );
    }
  }
  return defaults;
}

/** The options that a hint asks for although the call has no value for them without them: a key that the options type does not have. */
function optionsTheCallLacks(
  descriptor: Parameters<typeof optionDefaultsOf>[0],
  asked: Record<string, unknown>
): string[] {
  const defaults = optionDefaultsOf(descriptor);
  return Object.keys(asked).filter((key) => !(key in defaults));
}

/** The options that a hint asks for with the value that the call has without them. */
function optionsThatRepeatTheDefault(
  descriptor: Parameters<typeof optionDefaultsOf>[0],
  asked: Record<string, unknown>
): string[] {
  const defaults = optionDefaultsOf(descriptor);
  return Object.entries(asked)
    .filter(
      ([key, value]) => JSON.stringify(defaults[key]) === JSON.stringify(value)
    )
    .map(([key]) => key);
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
      expect(hint).not.toMatch(/\bskills?\b/i);
      // what the generic text names and the capability does not have
      expect(hint).not.toMatch(/deps=false|\bscope\b/);
    }
  );
});

describe('the options that the hints ask for', () => {
  test.each(withHint.map((descriptor) => [descriptor.id, descriptor]))(
    '%s: every word in double quotes is an option key of its options type or a value, and each is accounted for',
    (id, descriptor) => {
      expect(
        quotedWordProblems(
          descriptor.largeResultHint!,
          QUOTED_IN_HINTS[id as string]
        )
      ).toEqual([]);
    }
  );

  test.each(
    Object.entries(QUOTED_IN_HINTS)
      .filter(([, words]) => words.options)
      .map(([id, words]) => [id, words.options!])
  )(
    '%s: the hint asks for no option to be set to the value that the call has without it',
    (id, asked) => {
      const descriptor = byId.get(id as string)!;
      expect(optionsThatRepeatTheDefault(descriptor, asked as any)).toEqual([]);
    }
  );

  test.each(
    Object.entries(QUOTED_IN_HINTS)
      .filter(([, words]) => words.options)
      .map(([id, words]) => [id, words.options!])
  )(
    '%s: every option that the hint asks for is one that the call has a value for without it',
    (id, asked) => {
      const descriptor = byId.get(id as string)!;
      expect(optionsTheCallLacks(descriptor, asked as any)).toEqual([]);
    }
  );

  test('every capability with an entry in the table has a hint', () => {
    for (const id of Object.keys(QUOTED_IN_HINTS)) {
      expect(byId.get(id)?.largeResultHint).toBeDefined();
    }
  });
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

  test('an option that is asked for with the value that the call has without it is a problem, whether the runtime or the facade gives that value', () => {
    // the runtime passes { deps: false } when the caller sends no options
    expect(
      optionsThatRepeatTheDefault(byId.get('authn.journey.exportJourneys')!, {
        deps: false,
      })
    ).toEqual(['deps']);
    expect(
      optionsThatRepeatTheDefault(byId.get('authn.journey.exportJourneys')!, {
        deps: true,
      })
    ).toEqual([]);
    // the runtime passes nothing, and the facade leaves out the default scripts
    expect(
      optionsThatRepeatTheDefault(byId.get('script.exportScripts')!, {
        includeDefault: false,
      })
    ).toEqual(['includeDefault']);
    // the facade exports the dependencies by default
    expect(
      optionsThatRepeatTheDefault(
        byId.get('cloud.iga.workflow.exportWorkflows')!,
        {
          deps: false,
        }
      )
    ).toEqual([]);
    expect(
      optionsThatRepeatTheDefault(byId.get('config.exportFullConfiguration')!, {
        onlyRealm: false,
        includeStatic: true,
      })
    ).toEqual(['onlyRealm', 'includeStatic']);
  });

  test('an option that the call has no value for is a problem: the key is not one of the options', () => {
    expect(
      optionsTheCallLacks(byId.get('oauth2oidc.client.exportOAuth2Clients')!, {
        dep: false,
      })
    ).toEqual(['dep']);
    expect(
      optionsTheCallLacks(byId.get('oauth2oidc.client.exportOAuth2Clients')!, {
        deps: false,
      })
    ).toEqual([]);
    // a key that the facade lists with the value undefined is one that the call has
    expect(
      optionsTheCallLacks(byId.get('idm.config.exportConfigEntities')!, {
        entitiesToExport: ['managed'],
      })
    ).toEqual([]);
  });

  test('a word in double quotes that nothing accounts for is a problem, and so is an entry that the hint lacks', () => {
    const accounted: QuotedWords = { options: { includeDefault: true } };
    expect(
      quotedWordProblems(
        'Pass `options` with "includeDefault" set to true.',
        accounted
      )
    ).toEqual([]);
    expect(
      quotedWordProblems(
        'Pass `options` with "includeDefaults" set to true.',
        accounted
      )
    ).toEqual([
      'puts "includeDefaults" in double quotes, which nothing accounts for',
      'no longer puts "includeDefault" in double quotes',
    ]);
    // the value that the hint says is the one of the entry, not the other
    expect(
      quotedWordProblems(
        'Pass `options` with "includeDefault" set to false.',
        accounted
      )
    ).toEqual(['does not say that "includeDefault" is set to true']);
    expect(quotedWordProblems('Read one part.', undefined)).toEqual([]);
    expect(quotedWordProblems('Read "managed".', undefined)).toEqual([
      'puts "managed" in double quotes, which nothing accounts for',
    ]);
  });
});
