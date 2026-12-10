import { BUILTIN_SECURITY_CATALOGUE } from '../../ops/security/Catalogue';
import { runSecurityChecks } from '../../ops/security/Evaluate';
import type {
  SessionGateJourney,
  SessionGateNode,
  SessionGateNodeReference,
  SessionGateRecord,
  SessionGateSnapshot,
} from '../../ops/security/Journeys/Analysis';

/**
 * Journeys and nodes for the tests of the journey gating analysis, the source
 * that reads them and the checks that are built on them. Everything here is
 * made up: the names are sample data and no tenant is involved.
 */

/** The terminal nodes that every journey has. */
export const SUCCESS = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
export const FAILURE = 'e301438c-0bd0-429c-ab0c-66126501069a';

/** A node of a journey: its type, where each outcome leads, and the name the editor shows. */
export const ref = (
  nodeType: string,
  connections: Record<string, string>,
  displayName: string = nodeType
): SessionGateNodeReference => ({ nodeType, displayName, connections });

/** The configuration of a node, with the outcomes it offers. */
export const config = (
  id: string,
  outcomes: string[],
  extra: Partial<SessionGateNode> = {}
): SessionGateNode => ({
  _id: id,
  _outcomes: outcomes.map((outcome) => ({ id: outcome, displayName: outcome })),
  ...extra,
});

/** A journey with every flag set to its default; `extra` overrides them. */
export const journey = (
  id: string,
  entryNodeId: string,
  nodes: Record<string, SessionGateNodeReference>,
  extra: Partial<SessionGateJourney> = {}
): SessionGateJourney => ({
  _id: id,
  entryNodeId,
  nodes,
  enabled: true,
  innerTreeOnly: false,
  noSession: false,
  transactionalOnly: false,
  mustRun: false,
  ...extra,
});

/** A snapshot of journeys and the configurations of their nodes. */
export const snapshot = (
  journeys: SessionGateJourney[],
  nodes: SessionGateNode[] = [],
  unreadable: string[] = []
): SessionGateSnapshot => ({ journeys, nodes, unreadable });

const IDENTITY_STORE = ['TRUE', 'FALSE', 'LOCKED', 'CANCELLED', 'EXPIRED'];
const username = (to: string) => ref('ValidatedUsernameNode', { outcome: to });
const password = (to: string) => ref('ValidatedPasswordNode', { outcome: to });

/**
 * Build the nodes of a control. Every node id is unique in the realm, as the id of a node of a real tenant is, so that the
 * controls can be put into one realm without one control changing another.
 */
const IDS = (prefix: string) => ({
  u: `${prefix}-user`,
  p: `${prefix}-password`,
  g: `${prefix}-gate`,
  i: `${prefix}-inner`,
  s: `${prefix}-step`,
  c: `${prefix}-check`,
});

// a correct login: user name, password, Identity Store Decision True
const CL = IDS('cl');
const correctLogin = snapshot(
  [
    journey('ctl-correct-login', CL.u, {
      [CL.u]: username(CL.p),
      [CL.p]: password(CL.g),
      [CL.g]: ref('IdentityStoreDecisionNode', {
        TRUE: SUCCESS,
        FALSE: FAILURE,
        LOCKED: FAILURE,
        CANCELLED: FAILURE,
        EXPIRED: FAILURE,
      }),
    }),
  ],
  [
    config(CL.u, ['outcome']),
    config(CL.p, ['outcome']),
    config(CL.g, IDENTITY_STORE),
  ]
);

const INC = IDS('inc');
const GF = IDS('gf');
const PT = IDS('pt');
const PG = IDS('pg');
const NS = IDS('ns');
const DIS = IDS('dis');
const CAP = IDS('cap');
const IDF = IDS('idf');

/**
 * The synthetic controls of the analysis, one entry per control, each with the
 * journeys and node configurations that make it. They are the controls of the
 * research prototype; the incident is a journey whose only node asks for a user
 * name and then issues a session.
 */
export const CONTROLS: Record<string, SessionGateSnapshot> = {
  'ctl-correct-login': correctLogin,
  // the incident: Platform Username, then Success
  'ctl-incident-username-only': snapshot(
    [
      journey('ctl-incident-username-only', INC.u, {
        [INC.u]: username(SUCCESS),
      }),
    ],
    [config(INC.u, ['outcome'])]
  ),
  // a gate whose False outcome leads to Success
  'ctl-gate-false-to-success': snapshot(
    [
      journey('ctl-gate-false-to-success', GF.u, {
        [GF.u]: username(GF.p),
        [GF.p]: password(GF.g),
        [GF.g]: ref('IdentityStoreDecisionNode', {
          TRUE: SUCCESS,
          FALSE: SUCCESS,
          LOCKED: FAILURE,
          CANCELLED: FAILURE,
          EXPIRED: FAILURE,
        }),
      }),
    ],
    [
      config(GF.u, ['outcome']),
      config(GF.p, ['outcome']),
      config(GF.g, IDENTITY_STORE),
    ]
  ),
  // a parent that trusts an inner journey that has no gate, and that inner journey, which can be called by name
  'ctl-parent-trusts-ungated-inner': snapshot(
    [
      journey('ctl-parent-trusts-ungated-inner', PT.u, {
        [PT.u]: username(PT.i),
        [PT.i]: ref('InnerTreeEvaluatorNode', {
          true: SUCCESS,
          false: FAILURE,
        }),
      }),
      journey('ctl-inner-ungated', PT.s, {
        [PT.s]: ref('SetStateNode', { outcome: SUCCESS }),
      }),
    ],
    [
      config(PT.u, ['outcome']),
      config(PT.i, ['true', 'false'], { tree: 'ctl-inner-ungated' }),
      config(PT.s, ['outcome']),
    ]
  ),
  // a parent whose inner journey is a real login
  'ctl-parent-with-gated-inner': snapshot(
    [
      journey('ctl-parent-with-gated-inner', PG.i, {
        [PG.i]: ref('InnerTreeEvaluatorNode', {
          true: SUCCESS,
          false: FAILURE,
        }),
      }),
      ...correctLogin.journeys,
    ],
    [
      config(PG.i, ['true', 'false'], { tree: 'ctl-correct-login' }),
      ...correctLogin.nodes,
    ]
  ),
  // the incident again, with no session issued, and again, disabled
  'ctl-incident-nosession': snapshot(
    [
      journey(
        'ctl-incident-nosession',
        NS.u,
        { [NS.u]: username(SUCCESS) },
        { noSession: true }
      ),
    ],
    [config(NS.u, ['outcome'])]
  ),
  'ctl-incident-disabled': snapshot(
    [
      journey(
        'ctl-incident-disabled',
        DIS.u,
        { [DIS.u]: username(SUCCESS) },
        { enabled: false }
      ),
    ],
    [config(DIS.u, ['outcome'])]
  ),
  // a CAPTCHA proves nothing about the requester
  'ctl-captcha-only': snapshot(
    [
      journey('ctl-captcha-only', CAP.u, {
        [CAP.u]: username(CAP.c),
        [CAP.c]: ref('product-CaptchaNode', { true: SUCCESS, false: FAILURE }),
      }),
    ],
    [config(CAP.u, ['outcome']), config(CAP.c, ['true', 'false'])]
  ),
  // looking a user up is not authenticating one
  'ctl-identify-only': snapshot(
    [
      journey('ctl-identify-only', IDF.u, {
        [IDF.u]: username(IDF.c),
        [IDF.c]: ref('IdentifyExistingUserNode', {
          true: SUCCESS,
          false: FAILURE,
        }),
      }),
    ],
    [config(IDF.u, ['outcome']), config(IDF.c, ['true', 'false'])]
  ),
};

/** The journeys and nodes of several controls in one snapshot, as a realm that holds them all. */
export function realmOf(names: string[]): SessionGateSnapshot {
  const unique = <T extends { _id: string }>(items: T[]): T[] => [
    ...new Map(items.map((item) => [item._id, item])).values(),
  ];
  return snapshot(
    unique(names.flatMap((name) => CONTROLS[name].journeys)),
    unique(names.flatMap((name) => CONTROLS[name].nodes))
  );
}

/** The bundled checks that read the journeys source. */
export const JOURNEY_CHECKS = BUILTIN_SECURITY_CATALOGUE.checks.filter(
  (check) => check.read === 'journeys'
);

/** The check ids that report each journey, by the id of the journey, when the bundled journey checks run over these records. */
export async function journeyFindings(
  records: SessionGateRecord[]
): Promise<Record<string, string[]>> {
  const result = await runSecurityChecks({
    checks: JOURNEY_CHECKS,
    readSource: () => structuredClone(records),
  });
  const byJourney: Record<string, string[]> = {};
  for (const finding of result.findings)
    (byJourney[finding.subject.id] ??= []).push(finding.check);
  for (const ids of Object.values(byJourney)) ids.sort();
  return byJourney;
}
