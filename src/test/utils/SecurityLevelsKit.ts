/**
 * The fixtures of the tests of the levels of a mitigation: a made-up check of a
 * customer layer with three levels on the clients of a realm, and the layer
 * that holds it. Nothing here is a real configuration.
 */
import { SECURITY_CAPABILITIES } from '../../ops/security/Catalogue';
import type {
  SecurityCatalogueDocument,
  SecurityCheck,
  SecurityMitigationEntry,
} from '../../ops/security/SecurityTypes';

const BASELINE = SECURITY_CAPABILITIES.baseline;

export const GRANTS = 'advancedOAuth2ClientConfig.grantTypes';

export const client = (id: string, grantTypes: string[]) => ({
  _id: id,
  advancedOAuth2ClientConfig: { grantTypes },
});

/** Level 1 removes `bad` (and `worse` with it) from a client that has `bad`, level 2 sets the grants, and the hard stop empties them. */
export const levelsOf = (
  over: Record<string, Partial<SecurityMitigationEntry>> = {}
): SecurityMitigationEntry[] =>
  [
    {
      level: 1,
      strategy: 'assisted',
      summary: 'Remove the grants that are not allowed.',
      manual: { console: 'Clients' },
      reversible: true,
      preconditions: [],
      script: [
        {
          op: 'remove-values',
          path: GRANTS,
          values: ['bad', 'worse'],
          when: { path: GRANTS, op: 'containsAny', value: ['bad'] },
        },
      ],
      ...over['1'],
    },
    {
      level: 2,
      strategy: 'assisted',
      summary: 'Give the client only the safe grant.',
      manual: { console: 'Clients' },
      reversible: true,
      preconditions: [],
      script: [{ op: 'set', path: GRANTS, to: ['safe'] }],
      ...over['2'],
    },
    {
      level: 3,
      hardStop: true,
      strategy: 'assisted',
      summary: 'Give the client no grant at all.',
      manual: { console: 'Clients' },
      reversible: true,
      preconditions: [
        { kind: 'confirm', message: 'Clients lose every grant.' },
      ],
      script: [{ op: 'set', path: GRANTS, to: [] }],
      ...over['3'],
    },
  ] as SecurityMitigationEntry[];

export const checkOf = (over: Partial<SecurityCheck> = {}): SecurityCheck =>
  ({
    id: 'xx.grant',
    family: 'XGR',
    title: 'Client {element._id} has a grant that it should not have',
    risk: 'medium',
    applies: { deployments: ['cloud'] },
    read: 'oauth2-clients',
    evaluate: {
      type: 'each',
      where: {
        path: GRANTS,
        op: 'anyMatches',
        value: '^(bad|worse)$',
      },
    },
    subject: { type: 'oauth2-client', id: '{element._id}' },
    evidence: [GRANTS],
    mitigation: levelsOf(),
    requires: { lib: BASELINE },
    tests: [
      {
        name: 'a client with both grants',
        data: [client('c1', ['bad', 'worse'])],
        expect: 'finding',
      },
      {
        name: 'a client with the grant that only the second level fixes',
        data: [client('c2', ['worse'])],
        expect: 'finding',
      },
    ],
    ...over,
  }) as SecurityCheck;

export const layerOf = (
  checks: unknown[],
  extra: Partial<SecurityCatalogueDocument> = {}
): SecurityCatalogueDocument => ({
  schema: 1,
  catalogue: 'cust',
  namespace: 'xx',
  allowMitigations: true,
  checks: checks as SecurityCheck[],
  ...extra,
});

/**
 * The digest that the library gave the plan of the one check that it may write
 * (the HttpOnly flag of the journey cookie of a realm, from `false` to `true`)
 * before there were levels: a SHA-256 of the sorted JSON of the version, the
 * writes and the messages of the confirmations, worked out by the algorithm of
 * that release. A plan at level 1 has the same digest now.
 */
export const LEVEL_1_COOKIE_DIGEST =
  '1229ebd436fd74458b8cd88dc98f969db7fabdd0fa94d54f37bbb8ec5714f326';
