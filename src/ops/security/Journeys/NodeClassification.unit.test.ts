import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyNodeType,
  NODE_CLASSIFICATION,
  type NodeClass,
} from './NodeClassification';

const __dirname = dirname(fileURLToPath(import.meta.url));
const recordings = join(__dirname, '../../../test/mock-recordings');

/**
 * The node type ids of the recorded `getNodeTypes` answer. The directory names
 * carry a hash, so they are found by their prefix.
 */
function recordedNodeTypeIds(): string[] {
  const api = readdirSync(recordings).find((name) =>
    name.startsWith('NodeApi_')
  );
  const call = readdirSync(join(recordings, api)).find((name) =>
    name.startsWith('getNodeTypes_')
  );
  const folder = readdirSync(join(recordings, api, call))[0];
  const har = JSON.parse(
    readFileSync(join(recordings, api, call, folder, 'recording.har'), 'utf8')
  );
  const answer = JSON.parse(har.log.entries[0].response.content.text) as {
    result: { _id: string }[];
  };
  return answer.result.map((type) => type._id);
}

/** The ids that one list has and the other lacks, in both directions. */
function drift(table: string[], recorded: string[]) {
  const known = new Set(table);
  const seen = new Set(recorded);
  return {
    withoutRow: recorded.filter((id) => !known.has(id)).sort(),
    withoutType: table.filter((id) => !seen.has(id)).sort(),
  };
}

describe('the node classification table', () => {
  it('has a row for every node type of the recorded type list and no other', () => {
    const recorded = recordedNodeTypeIds();
    expect(recorded).toHaveLength(236);
    expect(drift(Object.keys(NODE_CLASSIFICATION), recorded)).toEqual({
      withoutRow: [],
      withoutType: [],
    });
  });

  it('notices a node type that is added to the platform or removed from it', () => {
    const table = Object.keys(NODE_CLASSIFICATION);
    expect(drift(table, [...table, 'BrandNewNode'])).toEqual({
      withoutRow: ['BrandNewNode'],
      withoutType: [],
    });
    expect(drift(table, table.slice(1))).toEqual({
      withoutRow: [],
      withoutType: [table[0]],
    });
  });

  it('keeps the class counts of the reviewed table', () => {
    const counts: Record<string, number> = {};
    for (const row of Object.values(NODE_CLASSIFICATION))
      counts[row.nodeClass] = (counts[row.nodeClass] ?? 0) + 1;
    expect(counts).toEqual({
      gate: 38,
      neutral: 115,
      'weak-signal': 40,
      proofing: 11,
      aggravator: 4,
      opaque: 23,
      delegating: 3,
      'gate-suspend': 1,
      anonymous: 1,
    });
    expect(
      Object.values(NODE_CLASSIFICATION).filter((row) => row.basis === 'judge')
    ).toHaveLength(172);
  });

  it('gives pass outcomes to gates only, and every gate at least one', () => {
    for (const [id, row] of Object.entries(NODE_CLASSIFICATION)) {
      if (row.nodeClass === 'gate') {
        expect(row.passOutcomes?.length).toBeGreaterThan(0);
      } else {
        expect([id, row.passOutcomes]).toEqual([id, undefined]);
        expect([id, row.conditionOutcomes]).toEqual([id, undefined]);
      }
      expect(['doc', 'judge']).toContain(row.basis);
      if (row.surface !== undefined)
        expect([true, 'conditional']).toContain(row.surface);
    }
  });

  it('names the identity sources of the reviewed table', () => {
    const sources = Object.entries(NODE_CLASSIFICATION)
      .filter(([, row]) => row.surface === true)
      .map(([id]) => id)
      .sort();
    expect(sources).toEqual([
      'IdentifyExistingUserNode',
      'UsernameCollectorNode',
      'ValidatedUsernameNode',
      'ZeroPageLoginNode',
      'product-CertificateUserExtractorNode',
    ]);
    expect(
      Object.entries(NODE_CLASSIFICATION)
        .filter(([, row]) => row.surface === 'conditional')
        .map(([id]) => id)
        .sort()
    ).toEqual([
      'AttributeCollectorNode',
      'QueryParameterNode',
      'RequestHeaderNode',
      'SetStateNode',
    ]);
  });

  it('is frozen, so that a caller cannot reclassify a node', () => {
    expect(Object.isFrozen(NODE_CLASSIFICATION)).toBe(true);
    expect(() => {
      (NODE_CLASSIFICATION as Record<string, unknown>).NewNode = {};
    }).toThrow(TypeError);
    const gate = NODE_CLASSIFICATION.IdentityStoreDecisionNode;
    expect(() => {
      gate.passOutcomes.push('False');
    }).toThrow(TypeError);
    expect(() => {
      (gate as { nodeClass: string }).nodeClass = 'neutral';
    }).toThrow(TypeError);
  });
});

describe('classifyNodeType', () => {
  it('returns the row of a known type', () => {
    expect(classifyNodeType('IdentityStoreDecisionNode')).toMatchObject({
      nodeClass: 'gate',
      passOutcomes: ['True'],
      conditionOutcomes: ['Expired', 'Cancelled'],
    });
    expect(classifyNodeType('ValidatedUsernameNode')).toMatchObject({
      nodeClass: 'neutral',
      surface: true,
    });
    expect(classifyNodeType('ScriptedDecisionNode').nodeClass).toBe('opaque');
  });

  it.each([
    'designer-4b76e2122a0541498f380072cd115683',
    'SomeTypeNewerThanTheTable',
    '',
    ' IdentityStoreDecisionNode',
    'identitystoredecisionnode',
    'constructor',
    '__proto__',
    'toString',
    'hasOwnProperty',
    'valueOf',
  ])(
    'treats %j, a type without a row, as opaque and never as neutral',
    (id) => {
      expect(classifyNodeType(id).nodeClass).toBe('opaque');
    }
  );

  it.each([undefined, null, 7, {}, ['IdentityStoreDecisionNode']])(
    'treats %j, which is not a node type id, as opaque',
    (id) => {
      expect(classifyNodeType(id as never).nodeClass).toBe('opaque');
    }
  );

  it('only ever returns the classes of the table or opaque', () => {
    const allowed: NodeClass[] = [
      'gate',
      'gate-suspend',
      'delegating',
      'neutral',
      'weak-signal',
      'proofing',
      'aggravator',
      'anonymous',
      'opaque',
    ];
    for (const id of Object.keys(NODE_CLASSIFICATION))
      expect(allowed).toContain(classifyNodeType(id).nodeClass);
  });
});
