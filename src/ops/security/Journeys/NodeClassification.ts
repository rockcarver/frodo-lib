/**
 * What a standard authentication node type means for the question "does a
 * path through this journey prove who the requester is?". The table is data:
 * one row per node type that the platform lists, and a type without a row is
 * opaque, never neutral (see {@link classifyNodeType}).
 *
 * - `gate`: verifies something about the requester. A path that leaves it by
 *   one of its `passOutcomes` is protected from there on; every other outcome
 *   is followed. The `conditionOutcomes` (credentials verified but a condition
 *   applies, for example an expired password) are followed and marked.
 * - `gate-suspend`: a gate only in a journey that suspends and looks the
 *   subject up from the identity (the node's `objectLookup` is true), or whose
 *   link is bound to the account by value: it goes to the address by which the
 *   account was looked up, and nothing in between can change that address (the
 *   analysis decides, see `analyzeSessionGates`).
 * - `delegating`: the outcome is decided by something else (an inner journey,
 *   the children of a page, a node that imitates another one); the analysis
 *   resolves it or treats it as opaque.
 * - `neutral`, `weak-signal`, `proofing`, `aggravator`, `anonymous`: the path
 *   follows every edge of the node; none of them is a gate.
 * - `opaque`: the node can decide or set the subject in a way that the table
 *   cannot say (scripts, remote calls, flows). Every opaque row says why, see
 *   {@link OpaqueReason}.
 */
export type NodeClass =
  | 'gate'
  | 'gate-suspend'
  | 'delegating'
  | 'neutral'
  | 'weak-signal'
  | 'proofing'
  | 'aggravator'
  | 'anonymous'
  | 'opaque';

/**
 * Why a node is opaque. Only `custom` is a node that the table lists as opaque
 * on purpose (a script, a remote call, a flow: customer logic that may well be
 * the gate); the analysis calls a journey that rests on a decision-shaped one
 * probably gated (info). The other three are doubts and give a journey to
 * review: `unreadable` (the node, or what is inside a page, could not be read or
 * followed), `unknown` (the node type has no row in the table, or the row says
 * that the outcomes are not confirmed) and `unmatched` (a gate of the table
 * whose stored outcomes match none of its pass outcomes).
 */
export type OpaqueReason = 'unreadable' | 'unknown' | 'unmatched' | 'custom';

/** One row of the node classification table. */
export interface NodeClassificationRow {
  nodeClass: NodeClass;
  /** Outcomes that count as passing the gate (case-insensitive, by outcome id or display name). */
  passOutcomes?: string[];
  /** `doc` when the platform documentation states the row, `judge` when it is a reviewer's judgement. */
  basis: 'doc' | 'judge';
  /** Outcomes that verify the credentials but report a condition (a policy finding, not a bypass). */
  conditionOutcomes?: string[];
  note?: string;
  /**
   * Whether the node can put an identity chosen by the requester on the path:
   * `true` always, `'conditional'` only under a condition that the analysis
   * does not resolve (a conditional node is not counted as an identity source).
   */
  surface?: true | 'conditional';
  /**
   * Why the node is opaque, on a row of the class `opaque`: `custom` for a node
   * that is opaque on purpose (the logic is the customer's or a remote system's),
   * `unknown` for one that is opaque because the table cannot say what it does
   * yet, such as a shipped node whose outcomes are not confirmed. A row of that
   * class without a reason is read as `unknown`, so that a missing reason can
   * only add findings.
   */
  reason?: 'unknown' | 'custom';
}

const STANDARD_NOTE =
  'standard node: collector, setter, account operation or attribute decision (reviewed by name)';
const RISK_SIGNAL_NOTE = 'risk or fraud signal: scores, does not authenticate';
const UNCONFIRMED_NOTE =
  'classified unknown until the outcomes are confirmed on a tenant (experiment E-J1)';
const PROOFING_NOTE =
  'identity proofing of a person, not binding to an existing account';
const DEVICE_SIGNAL_NOTE = 'device trust or risk signal';
const DEVICE_CONTEXT_NOTE =
  'device context: client-supplied metadata, not proof of identity';
const BOT_CHECK_NOTE = 'bot check, proves nothing about the subject';
const ONESPAN_SAMPLE_NOTE = 'OneSpan sample node';
const AUTHORIZATION_NOTE = 'authorization decision, not authentication';

/**
 * One row per line, in the order of the source table, so that a review can read it as a table.
 *
 * The table is the reviewed classification of the research prototype with
 * deliberate differences in the opaque rows. A node that Ping or OneSpan ships
 * and whose outcomes are not confirmed on a tenant is opaque with the reason
 * `unknown`, a doubt that gives a journey to review: `AmsterJwtDecisionNode` and
 * `TypingDNADecisionNode` (the prototype made them gates), `KbaVerifyNode`,
 * `BackChannelStatusNode` and the fifteen `OS_Auth_*` nodes (several are gates,
 * and several are enrolment steps, which is not known from the node reference).
 * Only a node whose logic is the customer's or a remote system's is `custom`,
 * opaque on purpose: a script, a remote call, a flow, the gateway and the two
 * `designer-*` rows. Those are custom Node Designer nodes of the tenant whose
 * node types the table was checked against; any other Node Designer node falls
 * to the row of a type that the table does not know, which is `unknown`, and
 * they stay so that the drift test, which compares the table with that list,
 * has nothing to explain.
 */
// prettier-ignore
const ROWS: Record<string, NodeClassificationRow> = {
  ADDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', conditionOutcomes: ['Password Expired', 'Cancelled'], note: 'Disabled/Account Expired/Account Locked are deny' },
  AcceptTermsAndConditionsNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  AccountActiveDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  AccountLockoutNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  AgentDataStoreDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc' },
  AkamaiAccountProtectorNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  AmsterJwtDecisionNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  AnonymousSessionUpgradeNode: { nodeClass: 'neutral', basis: 'doc', note: 'upgrades an anonymous session; a gate must precede it' },
  AnonymousUserNode: { nodeClass: 'anonymous', basis: 'doc', note: 'maps unauthenticated users to a named anonymous account: an intended ungated session' },
  AppPolicyDecisionNode: { nodeClass: 'neutral', basis: 'doc', note: AUTHORIZATION_NOTE },
  AttributeCollectorNode: { nodeClass: 'neutral', basis: 'doc', note: 'only if it collects the identity attribute', surface: 'conditional' },
  AttributePresentDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  AttributeValueDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  AuthLevelDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  AutonomousAccessDecisionNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  AutonomousAccessResultNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  AutonomousAccessSignalNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  BackChannelInitNode: { nodeClass: 'neutral', basis: 'doc', note: 'starts an async journey for another subject; names a journey (tree property); does not mint a session by itself' },
  BackChannelStatusNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  BackchannelNotificationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  BioCatchSessionCollectorNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  BioCatchSessionNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  BioCatchSessionProfilerNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  ChoiceCollectorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ClearNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  CombinedMultiFactorRegistrationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ConfigProviderNode: { nodeClass: 'delegating', basis: 'doc', note: 'inherits the outcomes of the node type it imitates; resolve via its configuration, else opaque' },
  ConsentNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  CookiePresenceDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  CreateObjectNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  CrowdStrikeDeviceDetails: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  CrowdStrikeDeviceIncidents: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  CrowdStrikeUserRiskAnalysis: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  CrowdStrikeZeroTrustAssessment: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  DaVinciNode: { nodeClass: 'opaque', basis: 'judge', reason: 'custom', note: 'PingOne DaVinci flow decides' },
  DataStoreDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc' },
  DebugNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  DeviceBindingNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  DeviceBindingStorageNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  DeviceGeoFencingNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_CONTEXT_NOTE },
  DeviceLocationMatchNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_CONTEXT_NOTE },
  DeviceMatchNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_CONTEXT_NOTE },
  DeviceProfileCollectorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  DeviceSaveNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  DeviceSigningVerifierNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc' },
  DeviceTamperingVerificationNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_CONTEXT_NOTE },
  DisplayUserNameNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  DuoNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', note: 'deprecated' },
  DuoUniversalPromptNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc' },
  EmailSuspendNode: { nodeClass: 'gate-suspend', basis: 'judge', note: 'single outcome; proves control of the mailbox. A gate when it looks the subject up, or when the link goes to the address by which the account was looked up; not a gate in a journey that only suspends and resumes without binding the link to the subject' },
  EmailTemplateNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  EnableDeviceManagementNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  FingerprintProfilerNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  FingerprintResponseNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  FlowControlNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  GetAuthenticatorAppNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  GoogleChromeDeviceTrust: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_SIGNAL_NOTE },
  IGCommunication: { nodeClass: 'opaque', basis: 'judge', reason: 'custom', note: 'Gateway Communication: PingGateway decides' },
  IdentifyExistingUserNode: { nodeClass: 'neutral', basis: 'doc', note: 'lookup by an attribute (for example mail); sets the subject', surface: true },
  IdentityAssertionDecisionNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc', note: 'PingGateway identity assertion (Windows Desktop SSO / Kerberos)' },
  IdentityStoreDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', conditionOutcomes: ['Expired', 'Cancelled'], note: 'False/Locked are deny' },
  IdxAuthRequestNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  IdxAuthStatusNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc', note: 'IdentityX Auth Request Decision' },
  IdxCheckEnrollmentStatus: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  IdxMobileAuthRequestNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  IdxMobileValidateAuthRequestNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc' },
  IdxSponsorUser: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  IncrementLoginCountNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  InnerTreeEvaluatorNode: { nodeClass: 'delegating', basis: 'doc', note: 'True = child reached its Success; gate iff the child journey is gated' },
  IntuneNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_SIGNAL_NOTE },
  IotAuthenticationNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc', note: 'Authenticate Thing (self-managed)' },
  IotRegistrationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  JumioDecisionNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  JumioInitiateNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  JwtPasswordReplayNode: { nodeClass: 'aggravator', basis: 'doc', note: 'stores the password in a session property' },
  KbaCreateNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  KbaDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  KbaVerifyNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  LdapDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', conditionOutcomes: ['Expired', 'Cancelled'] },
  LnrsIidqaGetQuizNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  LnrsIidqaQuizCollectorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  LnrsIidqaQuizDecisionNode: { nodeClass: 'gate', passOutcomes: ['Pass'], basis: 'doc' },
  LnrsOtpCollectorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  LnrsOtpDecisionNode: { nodeClass: 'gate', passOutcomes: ['Pass'], basis: 'doc' },
  LnrsOtpSelectNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  LnrsOtpSendNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  LoginCountDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  MessageNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  MetadataNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  MeterNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ModifyAuthLevelNode: { nodeClass: 'aggravator', basis: 'doc', note: 'raises the auth level of the session' },
  MultiFactorRegistrationOptionsNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  NuDataCaptchaNode: { nodeClass: 'weak-signal', basis: 'judge', note: BOT_CHECK_NOTE },
  NuDataInitializeNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  NuDataScoreNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  NuDataTriggerMFANode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  NuDataUpdateNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  OS_Auth_ActivateDeviceNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_AddDeviceNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_CheckActivationNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_CheckSessionStatusNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_GenerateChallengeNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_GetUserAuthenticatorNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_UserLoginNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_UserRegisterNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_VDPAssignAuthenticatorNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_VDPGenerateVOTPNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_VDPUserRegisterNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_ValidateEventNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_ValidateTransactionNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_VisualCodeNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_Auth_VisualCodeStopNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  OS_IDV_IdentityVerificationNode: { nodeClass: 'proofing', basis: 'judge', note: 'OneSpan document verification' },
  OS_Risk_CDDCNode: { nodeClass: 'weak-signal', basis: 'judge', note: 'OneSpan risk analytics' },
  OS_Risk_InsertTransactionNode: { nodeClass: 'weak-signal', basis: 'judge', note: 'OneSpan risk analytics' },
  OS_Sample_AttributesCollector: { nodeClass: 'neutral', basis: 'doc', note: ONESPAN_SAMPLE_NOTE },
  OS_Sample_ErrorDisplayNode: { nodeClass: 'neutral', basis: 'doc', note: ONESPAN_SAMPLE_NOTE },
  OS_Sample_StoreCommandNode: { nodeClass: 'neutral', basis: 'doc', note: ONESPAN_SAMPLE_NOTE },
  OS_Sample_TransactionCollector: { nodeClass: 'neutral', basis: 'doc', note: ONESPAN_SAMPLE_NOTE },
  OathDeviceStorageNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  OathRegistrationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  OathTokenVerifierNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc', note: '"Recovery Code" outcome must lead to Recovery Code Collector Decision' },
  OctopusNode: { nodeClass: 'neutral', basis: 'doc', note: 'Secret Double Octopus initiate; the gate is the Octopus Return node' },
  OctopusReturnNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', note: 'Secret Double Octopus' },
  OidcNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', note: 'OIDC ID Token Validator' },
  OneTimePasswordCollectorDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc' },
  OneTimePasswordGeneratorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  OneTimePasswordSmsSenderNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  OneTimePasswordSmtpSenderNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  OptOutMultiFactorAuthenticationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PageNode: { nodeClass: 'delegating', basis: 'doc', note: 'container; outcomes are the last inner node (v1) or "<innerId>-<outcome>" (v2); analyse the inner nodes' },
  PassthroughAuthenticationNode: { nodeClass: 'gate', passOutcomes: ['Authenticated'], basis: 'doc' },
  PasswordCollectorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PatchObjectNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PersistentCookieDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', note: 'possession of a signed cookie' },
  PingOneAuthorizeNode: { nodeClass: 'neutral', basis: 'doc', note: AUTHORIZATION_NOTE },
  PingOneCreateUserNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsFindWallets: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsIssue: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsPairWallet: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsRemoveWallet: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsRevoke: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsUpdate: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneCredentialsVerification: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc' },
  PingOneDeleteUserNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneIdentityMatchNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PingOneIdentityProviderHandlerNode: { nodeClass: 'gate', passOutcomes: ['Account exists', 'Account exists, no link', 'No account exists'], basis: 'doc', note: 'deprecated' },
  PingOneVerifyAuthentication: { nodeClass: 'gate', passOutcomes: ['Success', 'Success (Patch ID)'], basis: 'doc', note: 'deprecated' },
  PingOneVerifyCompletionDecisionNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  PingOneVerifyEvaluationNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  PingOneVerifyProofing: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  PolicyDecisionNode: { nodeClass: 'neutral', basis: 'doc', note: AUTHORIZATION_NOTE },
  PollingWaitNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ProfileCompletenessDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PushAuthenticationSenderNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PushRegistrationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  PushResultVerifierNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc' },
  PushWaitNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  QueryFilterDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  QueryParameterNode: { nodeClass: 'neutral', basis: 'doc', note: 'only if it writes the username key', surface: 'conditional' },
  RESTNode: { nodeClass: 'opaque', basis: 'judge', reason: 'custom', note: 'HTTP Client: outcome depends on the remote API (can be a verification)' },
  RadiusChallengeCollectorNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  RadiusDecisionNode: { nodeClass: 'gate', passOutcomes: ['Accept'], basis: 'doc', note: 'Challenge must lead to RADIUS Challenge Collector then back to the decision' },
  RecoveryCodeCollectorDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc' },
  RecoveryCodeDisplayNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  RegisterLogoutWebhookNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  RemoveSessionPropertiesNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  RequestHeaderNode: { nodeClass: 'neutral', basis: 'doc', note: 'only if it writes the username key', surface: 'conditional' },
  RequiredAttributesDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  RetryLimitDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ScriptedDecisionNode: { nodeClass: 'opaque', basis: 'judge', reason: 'custom', note: 'script defines the outcomes; can verify, can set the subject' },
  SecurID: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc', note: 'deprecated type id' },
  SelectIdPNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SessionDataNode: { nodeClass: 'neutral', basis: 'doc', note: 'reads the existing session: session-bound journey (step-up). Unknown whether AM refuses to run it without a session' },
  SetCustomCookieNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SetErrorDetailsNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SetFailureDetailsNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SetFailureUrlNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SetLogoutDetailsNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SetPersistentCookieNode: { nodeClass: 'aggravator', basis: 'doc', note: 'persists the login across sessions' },
  SetSessionPropertiesNode: { nodeClass: 'aggravator', basis: 'doc', note: 'writes session properties (claims can read them)' },
  SetStateNode: { nodeClass: 'neutral', basis: 'doc', note: 'only if it writes the username key', surface: 'conditional' },
  SetSuccessDetailsNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SetSuccessUrlNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  SocialProviderHandlerNode: { nodeClass: 'gate', passOutcomes: ['Account exists', 'No account exists'], basis: 'doc', note: 'both outcomes mean the IdP authenticated the user; deny: Social auth interrupted, Time Out' },
  SocialProviderHandlerNodeV2: { nodeClass: 'gate', passOutcomes: ['Account exists', 'No account exists'], basis: 'doc' },
  SocureDeviceIDCollector: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_SIGNAL_NOTE },
  SocureDocumentVerificationNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  SocureIdPlusAuth: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  TermsAndConditionsDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ThreatMetrixProfilerNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  ThreatMetrixReasonCodeNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  ThreatMetrixReviewStatusNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  ThreatMetrixSessionQueryNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  ThreatMetrixUpdateReviewNode: { nodeClass: 'weak-signal', basis: 'judge', note: RISK_SIGNAL_NOTE },
  TimeSinceDecisionNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  TimerStartNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  TimerStopNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  TypingDNADecisionNode: { nodeClass: 'opaque', basis: 'judge', reason: 'unknown', note: UNCONFIRMED_NOTE },
  TypingDNARecorder: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  TypingDNAResetProfile: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  TypingDNAShortPhraseCollector: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  UpdateJourneyTimeoutNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  UsernameCollectorNode: { nodeClass: 'neutral', basis: 'doc', surface: true },
  ValidatedPasswordNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ValidatedUsernameNode: { nodeClass: 'neutral', basis: 'doc', surface: true },
  VerifyAuthCollectorDecisionNode: { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', note: 'Twilio Verify' },
  VerifyAuthIdentifierNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  VerifyAuthLookupNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  VerifyAuthSenderNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  WebAuthnAuthenticationNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc', note: '"Recovery Code" must lead to Recovery Code Collector Decision; "No Device Registered" routing can enumerate users' },
  WebAuthnDeviceStorageNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  WebAuthnRegistrationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  ZeroPageLoginNode: { nodeClass: 'neutral', basis: 'doc', note: 'username/password from HTTP headers', surface: true },
  'designer-4b76e2122a0541498f380072cd115683': { nodeClass: 'opaque', basis: 'judge', reason: 'custom', note: 'custom Node Designer node: logic is customer code' },
  'designer-a605506774a848f7877b4d17a453bd39': { nodeClass: 'opaque', basis: 'judge', reason: 'custom', note: 'custom Node Designer node: logic is customer code' },
  hibpAuthNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_SIGNAL_NOTE },
  iProovNode: { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc' },
  onfidoCheckNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  onfidoRegistrationNode: { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  'product-CaptchaEnterpriseNode': { nodeClass: 'weak-signal', basis: 'judge', note: BOT_CHECK_NOTE },
  'product-CaptchaNode': { nodeClass: 'weak-signal', basis: 'judge', note: BOT_CHECK_NOTE },
  'product-CertificateCollectorNode': { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  'product-CertificateUserExtractorNode': { nodeClass: 'neutral', basis: 'doc', note: 'extracts the user from a client-supplied certificate; must be followed by Certificate Validation', surface: true },
  'product-CertificateValidationNode': { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc', note: 'only a gate if the certificate user is bound to the session subject' },
  'product-KerberosNode': { nodeClass: 'gate', passOutcomes: ['True'], basis: 'doc' },
  'product-PingOneProtectEvaluationNode': { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_SIGNAL_NOTE },
  'product-PingOneProtectInitializeNode': { nodeClass: 'neutral', basis: 'judge', note: 'starts Protect signal collection; nothing is evaluated yet, so it is not itself a signal' },
  'product-PingOneProtectResultNode': { nodeClass: 'neutral', basis: 'judge', note: "sends the journey's outcome back to Protect's model after the journey has already decided; telemetry for future sessions, not a signal in this one" },
  'product-ReCaptchaNode': { nodeClass: 'weak-signal', basis: 'judge', note: BOT_CHECK_NOTE },
  'product-Saml2Node': { nodeClass: 'gate', passOutcomes: ['Account exists', 'No account exists'], basis: 'doc', note: 'deny: Error' },
  'product-SecurIdNode': { nodeClass: 'gate', passOutcomes: ['Success'], basis: 'doc' },
  'product-WriteFederationInformationNode': { nodeClass: 'neutral', basis: 'judge', note: STANDARD_NOTE },
  provePrefillNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  proveTrustNode: { nodeClass: 'proofing', basis: 'judge', note: PROOFING_NOTE },
  spycloudAuthNode: { nodeClass: 'weak-signal', basis: 'judge', note: DEVICE_SIGNAL_NOTE },
};

/** Freeze a row and its outcome lists, so that nothing can reclassify a node at run time. */
function freezeRow(
  row: NodeClassificationRow
): Readonly<NodeClassificationRow> {
  Object.freeze(row.passOutcomes);
  Object.freeze(row.conditionOutcomes);
  return Object.freeze(row);
}

/** The classification of every standard authentication node type, by node type id. */
export const NODE_CLASSIFICATION: Readonly<
  Record<string, Readonly<NodeClassificationRow>>
> = Object.freeze(
  Object.fromEntries(
    Object.entries(ROWS).map(([id, row]) => [id, freezeRow(row)])
  )
);

const OPAQUE_ROW: Readonly<NodeClassificationRow> = Object.freeze({
  nodeClass: 'opaque',
  basis: 'judge',
  reason: 'unknown',
  note: 'a node type without a row in the classification is opaque, never neutral',
});

/**
 * Classify a node type. A type that has no row (a node of the tenant that the
 * table does not list, a type that is newer than the table, a hostile or
 * malformed id) is opaque with the reason `unknown`, never neutral, so that an
 * unknown node can only add findings.
 *
 * @param id - The node type id, for example `IdentityStoreDecisionNode`.
 * @returns The row of the type, or an opaque row when the table has none.
 */
export function classifyNodeType(id: string): Readonly<NodeClassificationRow> {
  return typeof id === 'string' && Object.hasOwn(NODE_CLASSIFICATION, id)
    ? NODE_CLASSIFICATION[id]
    : OPAQUE_ROW;
}
