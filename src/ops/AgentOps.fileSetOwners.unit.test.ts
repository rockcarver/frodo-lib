/**
 * Run tests
 *
 *        npm run test:only -- src/ops/AgentOps.fileSetOwners
 *
 * The walk of the one-owner rule for the agent types of the file sets
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0022-a-configuration-type-has-one-owner-in-every-layer.md):
 * every agent type that a deployment lists is pulled and pushed by exactly one type of the registry, or by the OAuth2 clients,
 * whose file-set type does not exist yet, or by the AI agents, whose file-set type is not in the registry yet. Three types of the
 * registry have one agent type each (the CIMD profiles, the trusted JWT issuers and the software publishers: the folder of their
 * golden files says which), the `agents` type has every other agent type, and the constant that says which are "every other" has
 * to leave out exactly the types that the others claim.
 *
 * The agent types are the ones that the recordings of the library hold in their answers of `realm-config/agents?_action=getAllTypes`,
 * which is what a deployment lists. Hermetic: it reads the recordings and the golden folders, nothing is written.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_TYPES_OUTSIDE_AGENTS_CONFIG } from './AgentOps';

const ROOT = fileURLToPath(new URL('../test', import.meta.url));
const RECORDINGS = join(ROOT, 'mock-recordings');
const GOLDEN = join(ROOT, 'golden');

/** Every `recording.har` below a folder. */
function harFiles(folder: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) found.push(...harFiles(path));
    else if (name === 'recording.har') found.push(path);
  }
  return found;
}

/** The agent types that the recordings of the modules of the agent types hold in an answer of the list of agent types. */
function recordedAgentTypes(): Set<string> {
  const types = new Set<string>();
  const folders = readdirSync(RECORDINGS).filter((name) =>
    /^(Agent|OAuth2CIMDProfile|OAuth2TrustedJwtIssuer|ConfigOps)/.test(name)
  );
  for (const folder of folders) {
    for (const path of harFiles(join(RECORDINGS, folder))) {
      const text = readFileSync(path, 'utf8');
      if (!text.includes('/realm-config/agents?_action=getAllTypes')) continue;
      for (const entry of JSON.parse(text).log.entries) {
        if (
          !entry.request.url.includes(
            '/realm-config/agents?_action=getAllTypes'
          )
        ) {
          continue;
        }
        try {
          const answer = JSON.parse(entry.response.content?.text ?? '{}');
          for (const item of answer.result ?? []) types.add(item._id);
        } catch {
          // an answer that is not JSON lists no type
        }
      }
    }
  }
  return types;
}

/** The agent types that a golden folder holds files for: the folders below `agents` of its files. */
function goldenAgentTypes(key: string): string[] {
  const types = new Set<string>();
  const realms = join(GOLDEN, key, 'files', 'realms');
  for (const realm of readdirSync(realms)) {
    const agents = join(realms, realm, 'realm-config', 'agents');
    for (const type of readdirSync(agents)) types.add(type);
  }
  return [...types].sort();
}

/** The three types of the registry that have one agent type each, with the agent type that their golden files have. */
const DEDICATED = [
  'oauth-cimd-profiles',
  'oauth-issuers',
  'oauth-software-publishers',
] as const;

/** What each owner claims: the agent types that it pulls and pushes. */
function claimsOf(): Record<string, (agentType: string) => boolean> {
  const dedicated = Object.fromEntries(
    DEDICATED.map((key) => {
      const [only] = goldenAgentTypes(key);
      return [key, (agentType: string) => agentType === only];
    })
  );
  return {
    ...dedicated,
    agents: (agentType) =>
      !AGENT_TYPES_OUTSIDE_AGENTS_CONFIG.includes(agentType),
    // the file-set type of the OAuth2 clients is not in the registry yet: their commands use the generic code until it is
    'OAuth2Client (not in the registry yet)': (agentType) =>
      agentType === 'OAuth2Client',
    // the file-set type of the AI agents is added later in the same series of pull requests
    'AIAgent (not in the registry yet)': (agentType) => agentType === 'AIAgent',
  };
}

describe('the agent types of the file sets have one owner each', () => {
  it('holds for every agent type that the recordings list, and the walk sees the types it has to see', () => {
    const recorded = recordedAgentTypes();
    const claims = claimsOf();

    expect([...recorded]).toEqual(
      expect.arrayContaining([
        '2.2_Agent',
        'AIAgent',
        'CIMDProfile',
        'IdentityGatewayAgent',
        'J2EEAgent',
        'OAuth2Client',
        'RemoteConsentAgent',
        'SharedAgent',
        'SoapSTSAgent',
        'SoftwarePublisher',
        'TrustedJwtIssuer',
        'WebAgent',
      ])
    );
    const owners = [...recorded].map((agentType) => [
      agentType,
      Object.entries(claims)
        .filter(([, claim]) => claim(agentType))
        .map(([owner]) => owner),
    ]);

    expect(owners.filter(([, who]) => who.length !== 1)).toEqual([]);
    expect(owners.length).toBeGreaterThanOrEqual(12);
  });

  it('is shown to fail: a type that two owners claim, and a type that none claims, are what the walk finds', () => {
    const claims = {
      ...claimsOf(),
      second: (agentType: string) => agentType === 'WebAgent',
    };
    const owners = (agentType: string) =>
      Object.entries(claims)
        .filter(([, claim]) => claim(agentType))
        .map(([owner]) => owner);

    expect(owners('WebAgent')).toEqual(['agents', 'second']);
    expect(owners('SoftwarePublisher')).toEqual(['oauth-software-publishers']);
  });

  it('has a golden folder for each of the three types that holds the files of one agent type, the one that it claims', () => {
    expect(goldenAgentTypes('oauth-cimd-profiles')).toEqual(['CIMDProfile']);
    expect(goldenAgentTypes('oauth-issuers')).toEqual(['TrustedJwtIssuer']);
    expect(goldenAgentTypes('oauth-software-publishers')).toEqual([
      'SoftwarePublisher',
    ]);
  });

  it('has no file of the agents type in the folder of an agent type that another owner pulls, and has files for several types', () => {
    const types = goldenAgentTypes('agents');

    expect(types.length).toBeGreaterThanOrEqual(3);
    expect(
      types.filter((type) => AGENT_TYPES_OUTSIDE_AGENTS_CONFIG.includes(type))
    ).toEqual([]);
  });

  it('names five agent types that the pull of the agents leaves out, once each, and the three types of the registry are among them', () => {
    expect(new Set(AGENT_TYPES_OUTSIDE_AGENTS_CONFIG).size).toBe(5);
    for (const key of DEDICATED) {
      for (const type of goldenAgentTypes(key)) {
        expect(AGENT_TYPES_OUTSIDE_AGENTS_CONFIG).toContain(type);
      }
    }
  });
});
