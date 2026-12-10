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
      gate: 36,
      neutral: 115,
      'weak-signal': 40,
      proofing: 11,
      aggravator: 4,
      opaque: 25,
      delegating: 3,
      'gate-suspend': 1,
      anonymous: 1,
    });
    expect(
      Object.values(NODE_CLASSIFICATION).filter((row) => row.basis === 'judge')
    ).toHaveLength(172);
  });

  it('keeps the outcomes and the surface of every gate and every identity source as they were reviewed', () => {
    // [type, class, pass outcomes, condition outcomes, surface]: a change of one row is a visible change of this list
    const reviewed = [
      [
        'ADDecisionNode',
        'gate',
        ['True'],
        ['Password Expired', 'Cancelled'],
        false,
      ],
      ['AgentDataStoreDecisionNode', 'gate', ['True'], [], false],
      ['AttributeCollectorNode', 'neutral', [], [], 'conditional'],
      ['DataStoreDecisionNode', 'gate', ['True'], [], false],
      ['DeviceSigningVerifierNode', 'gate', ['Success'], [], false],
      ['DuoNode', 'gate', ['True'], [], false],
      ['DuoUniversalPromptNode', 'gate', ['True'], [], false],
      ['EmailSuspendNode', 'gate-suspend', [], [], false],
      ['IdentifyExistingUserNode', 'neutral', [], [], true],
      ['IdentityAssertionDecisionNode', 'gate', ['Success'], [], false],
      [
        'IdentityStoreDecisionNode',
        'gate',
        ['True'],
        ['Expired', 'Cancelled'],
        false,
      ],
      ['IdxAuthStatusNode', 'gate', ['Success'], [], false],
      ['IdxMobileValidateAuthRequestNode', 'gate', ['Success'], [], false],
      ['IotAuthenticationNode', 'gate', ['Success'], [], false],
      ['LdapDecisionNode', 'gate', ['True'], ['Expired', 'Cancelled'], false],
      ['LnrsIidqaQuizDecisionNode', 'gate', ['Pass'], [], false],
      ['LnrsOtpDecisionNode', 'gate', ['Pass'], [], false],
      ['OathTokenVerifierNode', 'gate', ['Success'], [], false],
      ['OctopusReturnNode', 'gate', ['True'], [], false],
      ['OidcNode', 'gate', ['True'], [], false],
      ['OneTimePasswordCollectorDecisionNode', 'gate', ['True'], [], false],
      ['PassthroughAuthenticationNode', 'gate', ['Authenticated'], [], false],
      ['PersistentCookieDecisionNode', 'gate', ['True'], [], false],
      ['PingOneCredentialsVerification', 'gate', ['Success'], [], false],
      [
        'PingOneIdentityProviderHandlerNode',
        'gate',
        ['Account exists', 'Account exists, no link', 'No account exists'],
        [],
        false,
      ],
      [
        'PingOneVerifyAuthentication',
        'gate',
        ['Success', 'Success (Patch ID)'],
        [],
        false,
      ],
      ['PushResultVerifierNode', 'gate', ['Success'], [], false],
      ['QueryParameterNode', 'neutral', [], [], 'conditional'],
      ['RadiusDecisionNode', 'gate', ['Accept'], [], false],
      ['RecoveryCodeCollectorDecisionNode', 'gate', ['True'], [], false],
      ['RequestHeaderNode', 'neutral', [], [], 'conditional'],
      ['SecurID', 'gate', ['Success'], [], false],
      ['SetStateNode', 'neutral', [], [], 'conditional'],
      [
        'SocialProviderHandlerNode',
        'gate',
        ['Account exists', 'No account exists'],
        [],
        false,
      ],
      [
        'SocialProviderHandlerNodeV2',
        'gate',
        ['Account exists', 'No account exists'],
        [],
        false,
      ],
      ['UsernameCollectorNode', 'neutral', [], [], true],
      ['ValidatedUsernameNode', 'neutral', [], [], true],
      ['VerifyAuthCollectorDecisionNode', 'gate', ['True'], [], false],
      ['WebAuthnAuthenticationNode', 'gate', ['Success'], [], false],
      ['ZeroPageLoginNode', 'neutral', [], [], true],
      ['iProovNode', 'gate', ['Success'], [], false],
      ['product-CertificateUserExtractorNode', 'neutral', [], [], true],
      ['product-CertificateValidationNode', 'gate', ['True'], [], false],
      ['product-KerberosNode', 'gate', ['True'], [], false],
      [
        'product-Saml2Node',
        'gate',
        ['Account exists', 'No account exists'],
        [],
        false,
      ],
      ['product-SecurIdNode', 'gate', ['Success'], [], false],
    ];
    const actual = Object.entries(NODE_CLASSIFICATION)
      .filter(
        ([, row]) =>
          row.nodeClass === 'gate' ||
          row.nodeClass === 'gate-suspend' ||
          row.surface !== undefined
      )
      .map(([id, row]) => [
        id,
        row.nodeClass,
        row.passOutcomes ?? [],
        row.conditionOutcomes ?? [],
        row.surface ?? false,
      ]);
    expect(actual).toEqual(reviewed);
  });

  it('says why every opaque row is opaque: on purpose (custom) or not yet known, and no other row has a reason', () => {
    const reasons: Record<string, number> = {};
    for (const [id, row] of Object.entries(NODE_CLASSIFICATION)) {
      if (row.nodeClass === 'opaque')
        reasons[String(row.reason)] = (reasons[String(row.reason)] ?? 0) + 1;
      else expect([id, row.reason]).toEqual([id, undefined]);
    }
    expect(reasons).toEqual({ custom: 6, unknown: 19 });
    // a type that has no row is a doubt as well
    expect(classifyNodeType('NodeTypeOfTomorrow')).toMatchObject({
      nodeClass: 'opaque',
      reason: 'unknown',
    });
    expect(classifyNodeType('ScriptedDecisionNode').reason).toBe('custom');
  });

  it('lists as custom only the nodes whose logic is the customer or a remote system, one by one', () => {
    const custom = Object.entries(NODE_CLASSIFICATION)
      .filter(([, row]) => row.reason === 'custom')
      .map(([id]) => id)
      .sort();
    expect(custom).toEqual([
      'DaVinciNode',
      'IGCommunication',
      'RESTNode',
      'ScriptedDecisionNode',
      'designer-4b76e2122a0541498f380072cd115683',
      'designer-a605506774a848f7877b4d17a453bd39',
    ]);
  });

  it('classifies as unknown the shipped nodes whose outcomes are not confirmed on a tenant, with one note', () => {
    const unconfirmed = Object.entries(NODE_CLASSIFICATION)
      .filter(([, row]) => row.reason === 'unknown')
      .map(([id]) => id)
      .sort();
    expect(unconfirmed).toEqual([
      'AmsterJwtDecisionNode',
      'BackChannelStatusNode',
      'KbaVerifyNode',
      'OS_Auth_ActivateDeviceNode',
      'OS_Auth_AddDeviceNode',
      'OS_Auth_CheckActivationNode',
      'OS_Auth_CheckSessionStatusNode',
      'OS_Auth_GenerateChallengeNode',
      'OS_Auth_GetUserAuthenticatorNode',
      'OS_Auth_UserLoginNode',
      'OS_Auth_UserRegisterNode',
      'OS_Auth_VDPAssignAuthenticatorNode',
      'OS_Auth_VDPGenerateVOTPNode',
      'OS_Auth_VDPUserRegisterNode',
      'OS_Auth_ValidateEventNode',
      'OS_Auth_ValidateTransactionNode',
      'OS_Auth_VisualCodeNode',
      'OS_Auth_VisualCodeStopNode',
      'TypingDNADecisionNode',
    ]);
    for (const id of unconfirmed)
      expect(NODE_CLASSIFICATION[id]).toEqual({
        nodeClass: 'opaque',
        basis: 'judge',
        reason: 'unknown',
        note: 'classified unknown until the outcomes are confirmed on a tenant (experiment E-J1)',
      });
  });

  it('classifies as opaque the two gates whose outcomes are not confirmed on a tenant', () => {
    for (const id of ['AmsterJwtDecisionNode', 'TypingDNADecisionNode'])
      expect(NODE_CLASSIFICATION[id]).toMatchObject({
        nodeClass: 'opaque',
        reason: 'unknown',
      });
    expect(NODE_CLASSIFICATION.EmailSuspendNode.nodeClass).toBe('gate-suspend');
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
