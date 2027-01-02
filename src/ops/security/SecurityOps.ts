import { createHash } from 'node:crypto';
import { types } from 'node:util';
import type { State } from '../../shared/State';
import { removeUserInfo } from '../../utils/SensitiveDataUtils';
import { FrodoError } from '../FrodoError';
import { applySecurityMitigations, type SecurityWriteInternals } from './Apply';
import {
  acceptSecurityBaseline,
  assertSecurityRisk,
  canonicalSecurityRealm,
  compareSecurityBaseline,
  securityBaselineGoneSubjects,
  securityRealmProblem,
  validateSecurityBaseline,
  type AcceptSecurityBaselineOptions,
  type CompareSecurityBaselineOptions,
} from './Baseline';
import {
  BUILTIN_SECURITY_CATALOGUE,
  declaredSecurityChecks,
  loadSecurityCatalogue,
  resolveSecurityVersions,
  securityLayerContext,
  type LoadSecurityCatalogueOptions,
} from './Catalogue';
import policyDefaultsJson from './catalogue/policy.defaults.json' with { type: 'json' };
import {
  resolveSecurityComponents,
  securityComponentOfSource,
} from './Components';
import {
  runSecurityChecks,
  securityFirstMitigationPlan,
  securityMitigationPlansOf,
  securityPolicyProblems,
  simulateSecurityMitigation,
} from './Evaluate';
import {
  findSecurityFinding,
  type SecurityFindOptions,
  type SecurityFindResult,
} from './Find';
import {
  validateSecurityJournal,
  type SecurityJournal,
  type SecurityJournalEntry,
} from './Journal';
import { securityLevelChoiceOf, securityMitigationEntriesOf } from './Levels';
import { resolveSecurityWritePlans } from './Mitigate';
import {
  copyOfSecurityLayers,
  mergePolicy,
  prepareSecurity,
  securityCallPolicy,
  securityPolicyChanges,
} from './Prepare';
import { resolveSecurityProfile } from './Profiles';
import { createSecurityReferenceReader } from './References';
import { revertSecurityMitigations } from './Revert';
import { securityOwnMember } from './Safety';
import type {
  SecurityBaseline,
  SecurityCatalogueInput,
  SecurityCatalogueStatus,
  SecurityCheck,
  SecurityChecksValidationResult,
  SecurityCheckTestResult,
  SecurityComponent,
  SecurityDeployment,
  SecurityFinding,
  SecurityLoadedCatalogue,
  SecurityMitigationLevel,
  SecurityProfileInput,
  SecurityRisk,
  SecurityScanReport,
  SecuritySourceNotApplicable,
  SecuritySourceReader,
  SecurityUpcomingStep,
  SecurityVersions,
  SecurityWriteApproval,
  SecurityWritePlan,
  SecurityWriteResultStatus,
} from './SecurityTypes';
import { createSecuritySourceReader } from './Sources';
import {
  createSecuritySourceWriter,
  isSecurityElementSource,
  securityStrategyOf,
} from './Writers';

export type SecurityChecks = {
  /**
   * Load the bundled catalogue and optional customer data layers, applying the version, safety and capability gates, and the profile in force (`nist` when none is named): a check that follows a schedule has the risk of the evaluation day, today or the `asOf` day, and `riskDates`, the later days on which it rises; a check that the profile does not select is named in `profile.notRun`, and one whose risk the profile puts below that of `nist` in `profile.lowered`. The bundled profiles are listed in `profiles`. A profile that cannot be used is refused. Nothing is read from a tenant or from the file system. A check that cannot be loaded is listed with its reason, never skipped silently, and a customer layer that disables a check or changes its risk is listed in `disabled` and `overridden`. The policy of the call holds only the values that differ: they are merged on the defaults and then on the profile, as for a scan, and a key that is not a key of the policy, or a value of the wrong type, is refused.
   * @param {LoadSecurityCatalogueOptions} options Layers, policy, profile, as-of day, runtime versions (the running library version when left out; `lib` is required when versions are given)
   * @returns {SecurityLoadedCatalogue} the loaded checks, layer provenance, definitions not loaded, disabled and overridden checks, problems, the evaluation day and the profiles
   * @throws {FrodoError} if the supplied versions are not usable semantic versions, the profile or the policy cannot be used or the as-of day is not today or later
   */
  load(options?: LoadSecurityCatalogueOptions): SecurityLoadedCatalogue;
  /**
   * Validate catalogue definitions as an author would and run their inline test fixtures, including the simulation of each scripted mitigation. Every problem of every layer is reported; the same layer that makes a scan refuse a check is a problem here. A profile that is given is validated too and its problems are reported; it selects nothing, so that every check is tested. The tests of a bundled check run with the shipped policy values, the ones they were written for, whatever the profile or the policy sets; the tests of a check of a customer layer run with the policy of the call, merged on the defaults and the profile. A key that is not a key of the policy, or a value of the wrong type, is a problem; a policy that is not an object is refused.
   * @param {LoadSecurityCatalogueOptions} options Layers, policy, profile and version settings
   * @returns {Promise<SecurityChecksValidationResult>} a promise resolving to the problems, definitions not loaded, inline-test results, layer provenance, and disabled and overridden checks
   * @throws {FrodoError} if the supplied versions are not usable semantic versions or the policy is not an object or cannot be merged
   */
  validate(
    options?: LoadSecurityCatalogueOptions
  ): Promise<SecurityChecksValidationResult>;
  /**
   * Describe the catalogue version, its layers, the definitions not loaded and the profile in force, without reading a tenant. The policy is merged and checked as for `load`.
   * @param {LoadSecurityCatalogueOptions} options Layers, policy, profile, as-of day and version settings
   * @returns {SecurityCatalogueStatus} the catalogue version, layers, runtime versions, definitions not loaded, disabled and overridden checks, the evaluation day and the profile in force
   * @throws {FrodoError} if the supplied versions are not usable semantic versions, the profile or the policy cannot be used or the as-of day is not today or later
   */
  status(options?: LoadSecurityCatalogueOptions): SecurityCatalogueStatus;
};

export type SecurityBaselines = {
  /**
   * Compare current findings with a baseline and produce the next baseline. The input baseline is not changed and nothing is written; the caller persists the result. A realm is read in its canonical form: `alpha`, `/alpha` and `/alpha/` are one realm. A baseline is refused unless every record names its component, one of `am`, `idm` and `cloud`, and has a realm only when the component is `am` (a finding about the whole of Access Management has none); a baseline written before findings carried a component is refused with one fixed sentence and is never converted or read as new and resolved findings, so it has to be created again. A comparison resolves and prunes only the records of the components it covered (`components`, all when left out) and, for a record of the component `am`, of the realm it was narrowed to; a record that has no realm (every record of another component) is never resolved or pruned by a realm. The baseline is copied once with `structuredClone`, so a getter in it is read once and its value is the one that is checked and used, and a proxy or a value that is not data is refused with a fixed text; a member that an object only inherits from a prototype is a member that is not there. A record is about a finding when the two have one identity: the same component, check, realm (in its canonical form), subject type and subject id as the finding shows it. The id that a scan prints is a handle, a label for a person to quote; it is the key that the next baseline files a record under, and it is never read to decide whether a record is about a finding, so a record is found again whatever id its finding has now. Two findings of one identity cannot be told apart: each is reported as new, none is written, and a record of that identity is neither changed nor resolved. A record of a dated finding holds `next`, the day on which its risk rises next and what it rises to; it changes only when a step passes or the profile changes, and the evaluation day is not written, so that a baseline changes at a step and not daily. A reopened finding whose risk rose on a day after its record was last seen says that day in `dated`. A finding that has a record is `reopened` when its risk is higher than that of the record, when the acknowledgement has expired or the record was marked mitigated, when there is a way to Success that no gate stops and that the record does not hold (`newSteps` names its steps), and, where one side has no ways, when the fingerprint differs; it is also reopened when it comes back after its record was resolved or superseded. Ways that are gone do not reopen it (`reduced`), and neither does a rename of a step. Of an acknowledged finding, what the check read and differs from what was accepted is listed in `changed` until it is accepted again. The records that no finding is about any more are listed in `gone`: `superseded` when another bundled journey check now reports the same journey (the new finding names them in `supersedes`), `withdrawn` when everything that was read is as it was, so that a newer library or catalogue, or a changed policy, no longer reports it, and `resolved` otherwise. A record that holds digests of what was read is judged only when the `subjects` of the run say what is there now: without them, or when a subject is there and could not be read whole, the record is left as it is. `prune` removes the resolved and the superseded records and keeps the withdrawn ones. The first comparison that finds a record without ways writes them as they are now, so what is there then is accepted with the record; `multipleWays` lists the acknowledged journey findings for which there is more than one way. The records of the next baseline are in the order of their keys by UTF-16 code unit, whatever the locale.
   * @experimental
   * @param {SecurityFinding[]} findings Current security findings
   * @param {CompareSecurityBaselineOptions} options Baseline, failure threshold, clock, pruning, evaluated checks, realm and metadata settings
   * @returns {SecurityBaselineComparison} the status of each finding, the records that are gone, the summary and the next baseline
   * @throws {FrodoError} if failOn is not one of the six risks, or the baseline is not a usable schema 1 document (a baseline whose records carry no component included, a record that has no subject with a text type and a text id, or two records that are about one finding), or a finding has no text component, check, id or subject, or would make a record that the library refuses
   */
  compare(
    findings: SecurityFinding[],
    options?: CompareSecurityBaselineOptions
  ): ReturnType<typeof compareSecurityBaseline>;
  /**
   * Acknowledge one finding, or every finding of one check in one realm (or of a check that has no realm), in baseline data. The owner and the reason are mandatory, and the acknowledgement expires after 90 days unless a date is given; a date before today is refused. An acknowledgement ends when a step raises the risk, so a record whose `next` step has passed is refused: the baseline is compared again first. The input is not changed. The finding of an id is the record filed under that key, by equality (the start of an id selects nothing); the key is the handle that a scan printed, which a later comparison may replace. The baseline is read as `compare` reads it: copied once, checked, and only the copy is used.
   * @experimental
   * @param {SecurityBaseline} baseline Baseline to update
   * @param {AcceptSecurityBaselineOptions} options Finding id or check, realm (required with a check only when the records of that check are in more than one realm, and refused for a check whose records belong to no realm), owner, reason and expiry
   * @returns {SecurityBaseline} a new baseline with the acknowledgement
   * @throws {FrodoError} if the baseline is not usable (a baseline whose records carry no component included), the selector, owner, reason, expiry or realm is not usable, or nothing matches
   */
  accept(
    baseline: SecurityBaseline,
    options: AcceptSecurityBaselineOptions
  ): SecurityBaseline;
};

export type SecurityMitigations = {
  /**
   * EXPERIMENTAL: plan the mitigation of findings on the data that is there now. Nothing is written: the library only reads, and only the sources of the findings' checks, each once. For each finding the plan says whether it is ready (the writes it would make, resolved from the live data and proven on a copy of it), a manual task, changed since the caller saw it, gone, unreadable or refused, and why. A plan is made for one level of the finding: the level of the `level` option, which is level 1 when it is left out and never another, so that nothing is chosen for the caller. A finding that has no plan at that level is refused with a fixed text, and the plan lists the `levels` that the finding has, with no value in them: the level, whether it is the hard stop, and the strategy. The plan of a hard stop always holds a sentence of the library, among its confirmations, that says that it blocks further use of the flaw from now on, ends no session that exists, revokes no privilege that was already granted and undoes nothing that already happened; the digest of the plan covers the confirmations and, from level 2 on, the level, so an approval of one level never applies another. A plan that would write a journey also reads everything that names the journey, as `frodo.authn.journey.findJourneyReferences` does (also when the data of the finding comes from a `readSource` of the caller), and says it among its confirmations: for each type of holder the count and the first names (at most 20 names in all), and what the library cannot see. When that read fails the plan is `unreadable` and nothing can be written; a change that something that names the journey forbids is `refused`. The plan of a change for a ForgeOps or Classic connection also says, as a confirmation, that the deployment does not report whether it accepts direct changes; nothing is asked of the environment to say it. The digest of a plan covers all of these, every holder included, so that a holder that appears after the person looked voids the approval. The finding that is passed in counts for its id, its check, its realm and its fingerprint only. The plan is made under the policy, layers and parameters that it is given, so pass those of the scan: the fingerprint covers what a finding shows and not the policy, so a scan made under another policy can show a different plan from the one that comes back. The `writes` of a plan hold raw configuration values: never print, log, store or send them; the `report` of a plan is the printable form.
   * @experimental
   * @param {SecurityFinding[]} findings Findings of one realm, as a scan returned them
   * @param {PlanSecurityMitigationOptions} options Parameters of the mitigations, the level, realm, policy, profile, layers, runtime versions and the source reader
   * @returns {Promise<SecurityWritePlan[]>} a promise resolving to one plan for each finding, in the order of the findings
   * @throws {FrodoError} if an entry of the findings is not a finding (it needs a text `id`, `check` and `realm`), if the findings are from more than one realm or from another realm than the one given, or if an option is not usable (a level that is not a whole number from 1 to 5 or the text `hard-stop`, an invalid policy value, unusable versions)
   */
  plan(
    findings: SecurityFinding[],
    options?: PlanSecurityMitigationOptions
  ): Promise<SecurityWritePlan[]>;
  /**
   * EXPERIMENTAL: write the mitigation of findings to a deployment, one finding at a time, in the order given, and only what the caller approved. For each finding the library reads the object again and plans again by the same code as `plan`: it never writes what a caller passes in, and it never writes a source that has no writer of the library. One level is applied, the level of the `level` option: level 1 when it is left out and never another, so that nothing is escalated, and a finding that has no plan at that level is refused with a fixed text and nothing written. The approval of a finding is for the level of its plan: an approval of one level is never an approval of another. The finding is refused, with nothing written, unless: its check is a check of the library that is on the list of writes the library may make (the HttpOnly flag of the journey cookie of a realm, from `false` to `true`; account lockout of a realm, turned on, and, only on a realm still at the AM/Cloud default for each, the failure count raised to 10, the failure-counting window widened to 1440 minutes and invalid attempts stored centrally; PKCE of the OAuth2 provider of a realm, from the text `false` to `true` (a provider that answers a boolean has no plan that writes); the signing algorithm of client-side tokens of the OAuth2 provider, from each quantum-vulnerable algorithm of the bundled policy to `HS256`, only when the realm maps an ESV secret of its own with an enabled version to the secret label `am.services.oauth2.stateless.signing.HMAC`, which is read right before the journal is written (no secret is created, changed or read); and, for the three journey checks that offer levels, level 1, which makes a journey an inner journey only, and the hard stop, which disables it; level 2, which would make a journey issue no session, is not on the list and is refused with no request); the write is listed for the type of the deployment (every write of the list names a Cloud tenant only; a type that no write names is refused with no request); the environment allows it, asked again for every finding (a Cloud tenant says that it is neither immutable nor locked, and an answer that cannot be read is a refusal; a ForgeOps or Classic deployment must not answer as a Cloud tenant, and the person accepted, with the approval, that it cannot say more); for a change to a journey, everything that names it is read again, and nothing that forbids the change names it; the approval of the finding is for exactly the plan that is there now (the fingerprint of the finding and the `writesDigest` of the plan); the journal has room; and the conditions of the mitigation are all confirmations (a condition about references or traffic cannot be checked by the library, so it refuses). Then the library gives `saveJournal` the whole next journal, with the entry `pending`, and waits for it: a hook that rejects or throws means no write. It sends the whole object back (for the authentication settings and the OAuth2 provider the object of the realm, for a journey the stored tree of the one journey of the finding, found by the name that the plan read), as the platform answered it a moment ago, with exactly the planned property changed and proven so (every other member is sent as it was read, secret references included, the top-level revision `_rev` excepted, which is left out of what is sent because Access Management refuses it in the authentication settings; a shared secret that the platform handed out in the clear is never sent back: the finding is refused. The one exception is `advancedOAuth2Config.hashSalt` of the OAuth2 provider, which a read answers and a write of the provider sends back exactly as it was read). It sends no revision precondition, so a change that someone else makes between its read and its request is overwritten and not seen. It reads the object again and compares it with what it sent, in every path (only the top-level `_rev` of the stored object is left out, since a platform may change it by itself), and runs the check again on what it read: the result is `applied` only when the object is as sent and the finding is gone. A read-back that is not as expected is `unexpected`, lists the paths that differ (never a value), stops the run, and is never put back by the library; one that cannot be made leaves the entry `pending`. What the caller hands over is read once, before the first request, and the copy is what is used. A finding counts for its `id`, `check`, `realm` and `fingerprint`, an approval for its `findingId` and `writesDigest`, each as a member that the object has itself and holds as data: a member that only a prototype holds, a member that is not enumerable and a member that is not text are a member that is not there (the finding is then refused as not a finding or as changed, and the approval as not well formed: it fails closed), and a getter, a proxy, a hole in a list and an entry that is not enumerable are refused, and nothing of the caller is called while the findings and the approvals are read. The journal, the parameters, the policy, the versions and the layers are copied once with `structuredClone`: a getter in them is read once and its value is the one used, a proxy or a value that cannot be copied is refused. The options object itself is copied with `Object.assign`, so a getter of the options is read once. Whatever is wrong with one finding is the result of that finding, with a fixed text that names no value of the configuration; for a write that the platform did not take, the text ends with what the platform answered (see `reason` of the result). The `saveJournal` hook is called again, with the entry as it ended, after the write.
   * @experimental
   * @param {SecurityFinding[]} findings Findings of one realm, as a scan returned them
   * @param {ApplySecurityMitigationOptions} options What the caller approved, the journal it holds, the `saveJournal` hook (required), and the parameters, level, realm, policy, profile, layers and runtime versions of the plan
   * @returns {Promise<SecurityWriteResult[]>} a promise resolving to one result for each finding, in the order of the findings
   * @throws {FrodoError} before anything is read or written, if the options cannot be read (a getter or a proxy that throws), `saveJournal` is not a function, the journal is not usable, the approvals or the findings are not a list or cannot be read (a proxy, a list with a hole, an entry or a member that is a getter), the layers are not a list or cannot be copied (a proxy, a value that cannot be copied), the parameters or the policy are not an object, an entry of the findings is not a finding (its realm must be a realm name), the findings are from more than one realm or from another realm than the one given, the realm given is not a realm name, or another option is not usable (a level that is not a whole number from 1 to 5 or the text `hard-stop`, an invalid policy value, unusable versions); no message holds a value that the caller wrote (the id of a finding and the entry of a result, with its realm, its subject and the version of the library, are the caller's own data and come back in the results)
   */
  apply(
    findings: SecurityFinding[],
    options: ApplySecurityMitigationOptions
  ): Promise<SecurityWriteResult[]>;
  /**
   * EXPERIMENTAL: write back the values that a journal says a mitigation replaced, for the entries that a run or finding ids select, one entry at a time, in the order of the journal. An entry is reverted only when it is an applied, reversible entry of a check of the library whose changes are exactly the inverse of a write on the list of writes that the library may make (the journal is data that a caller hands back, so what an entry says is never enough: the origin of its check comes from the catalogue, and the source of its writer from the check, never from the entry). Any other selected entry is refused with the reason, and a second revert of an entry is such a refusal; so is an entry of another realm than the one of the call (the realm that is asked for, else the default realm of the deployment), since the realm of an entry is the one thing that nothing can check and so never chooses where to write. A hard stop is reverted like any other change, which turns the journey on again while it is still off; a journal cannot show who turned a journey off, so ask the person about each entry, as for any revert. An entry whose change is not listed for the type of the deployment is refused with no request. An entry is also refused when its changes are not what one level of the mitigation of its check writes, or when its finding id is not the id of a finding of its check about what its subject names, in its realm (for a journey the journey of that name, for a setting of a realm that realm). These tests refuse what no mitigation could have written; a journal is not signed, so they do not say who wrote an entry. For an entry that can be reverted the environment is asked again, by the same rule as `apply` and without the confirmation of `apply` (a revert writes back a value that the person saw), the object of the realm of the entry is read again, and every property of the entry must still be what the entry says it was given (otherwise the result is `changed` and nothing is written); the object that is sent is the object that was read with only those properties set to what they had, so that a change that someone made to another property since is kept. The entry is `pending` in the journal, through `saveJournal`, before the request, and the object is read back and compared as `apply` does; an `unexpected` read-back stops the run and is never put back. The same limits hold: no revision precondition is sent, so a change made between the read and the request is overwritten and not seen. What the caller hands over is read once, before the first request, and the copy is what is used: the journal and the selector are copied once with `structuredClone` (a getter in them is read once and its value is the one used, a proxy or a value that cannot be copied is refused), the options object is copied with `Object.assign` (a getter of the options is read once), and a member that an object only inherits from a prototype is a member that is not there.
   * @experimental
   * @param {RevertSecurityMitigationOptions} options The journal, the run or the finding ids that select the entries, the realm that the call is for (optional, the default realm of the deployment when it is left out, as for a scan and a plan), and the `saveJournal` hook (required)
   * @returns {Promise<SecurityWriteResult[]>} a promise resolving to one result for each selected entry, in the order of the journal; each result carries the entry, with its realm, in the state it ended in (the entry is the one of the journal that the caller gave, so its text is the caller's own)
   * @throws {FrodoError} before anything is read or written, if the options cannot be read (a getter or a proxy that throws), `saveJournal` is not a function, the journal is not usable (the realm of every entry must be a realm name), the finding ids are not a list of text, the realm given is not a realm name, or the selector names nothing; no message holds a value that the caller wrote (the entries and the ids in the results are the caller's own data)
   */
  revert(
    options: RevertSecurityMitigationOptions
  ): Promise<SecurityWriteResult[]>;
};

/**
 * Read-only security scanning of a realm. EXPERIMENTAL: the formats of finding ids, fingerprints, baselines and catalogue layers may change before 5.0.0, and a baseline written by one prerelease may not be valid for the next.
 *
 * @experimental
 */
export type Security = {
  /**
   * Scan one realm with the bundled checks and optional customer layers, under a profile (`nist` when none is named): the profile says which checks run, their risk and policy values, and the dates of the checks that follow a schedule. A finding of a dated check says its `schedule`, and the report counts in `upcoming` how many findings rise on each later day. With `asOf`, a day that is today or later, the risks and the acceptance expiry are those of that day, so is the exit code, and the report says `preview` and has no `nextBaseline`. The scan only reads: it never changes a tenant, a file or a connection profile. Each source is read once, a source that cannot be read is reported, never skipped, and a source that the deployment does not offer in the root realm of a Cloud tenant is reported as not applicable and does not make the scan incomplete. A baseline that is given is checked before any source is read. The `components` option selects the components that the scan covers (`am`, `idm` and `cloud`; all of them when it is left out): a check of another component is not run and its source is not read, and a baseline record of another component is neither compared, resolved nor pruned. With a baseline the scan also reads what tells the records that are gone apart (see `baseline.compare`); the records of the bundled journey checks are judged only when every one of them that applies ran, so a scan of selected checks leaves them as they are. Without `am` there is no realm: none may be given, the findings belong to no realm, and `environment.realms` of the report is empty. The Identity Management source reads one configuration entity of the platform, on a Cloud or ForgeOps deployment only (on a Classic deployment it is reported as not applicable); a credential that may not read it makes the source unreadable, and the scan incomplete. The certificate checks of the component `cloud` read the certificates of a Cloud Environment with one request, which needs the scope `fr:idc:certificate:read` (a session without it, such as a browser or device login, leaves the scan incomplete); on other deployments the checks are skipped. The checks of the published keys read the keys that the OAuth 2.0 provider of the realm publishes, without a credential, at an address made of the host and the realm (a realm without a provider publishes none). The SAML checks read the list of the providers of the realm and, for each hosted entity, its configuration and the metadata that the platform exports; one entity that cannot be read makes the source unreadable. The checks of the secret mappings read the mappings of the secret stores of the realm (the store `ESV` on Cloud; the global secret stores are not read) and judge each by its label; `coverage.secretLabelsUnknown` counts the labels whose key the library cannot tell. On Cloud, `secrets.mapping-secret-missing` reads those mappings and the list of the ESV secrets, which holds no value, and reports a mapping that names a secret which does not exist; a mapping list or a secret list that cannot be read leaves the scan incomplete, and so does a session without the scope `fr:idc:esv:read` (a service account and a browser login on the built-in client with its default scopes have it; a login with a client of your own, or one whose client refused the default scopes, does not). Each finding lists its mitigation as a list of plans, one for each level that applies to it, in the order of the levels; three journey checks of the library offer up to three levels (inner tree only, no session and the hard stop), every other check of the library offers one, and a check of a customer layer may offer up to five. No id, fingerprint or baseline record is made from the plans. The host of the connection is written into the environment of the report and of the baseline that the scan makes without its user info (`https://user:password@host/am` is written as `https://host/am`), because both are made to be passed on; a host without user info is written as it is.
   * @experimental
   * @param {ScanSecurityOptions} options Profile, as-of day, realm, components, filters, policy, layers, baseline, strictness, runtime versions and failure threshold
   * @returns {Promise<SecurityScanReport>} a promise resolving to findings, explicit coverage, the comparison with the baseline, the profile in force, the next baseline (not for a preview) and the exit code (0 clean, 1 a new or reopened finding at or above failOn, 2 incomplete coverage)
   * @throws {FrodoError} if an option is not usable (an unknown or invalid profile, an as-of day before today, an unknown risk in failOn, unusable versions, an invalid policy value, an unknown check or family, components that are empty, not a list or name a component that does not exist, or a realm together with components that do not include `am`)
   */
  scan(options?: ScanSecurityOptions): Promise<SecurityScanReport>;
  /**
   * EXPERIMENTAL: find the finding that an id names, without a scan. A finding id is searched, not decoded: the family in it names the checks it can be, the realm is given or one of the realms of the deployment, and the subjects of a check are made from the realm or are the elements of one list (the journeys, the OAuth 2.0 clients) that is read once; the pairs of a check and a subject whose digest starts like the id are the candidates. Only the sources of the checks of the candidates are read. The journeys source is read for the candidates and the journeys they evaluate, so that it reads the pages and the inner evaluators of every journey (the callers of a journey are found in them) and the gates of the journeys of that closure, or of every journey when the read is widened (a cycle of two journeys or more, a chain longer than the analysis follows), so that it reads no more than a scan. It does not read all nodes of the realm with one request, as a scan does, which takes most of the time of a scan of a large realm: it reads the nodes that it needs one by one or in lists by type (the pages, the inner evaluators and the nodes that are not named at the first version of their type), with the same result, and reads all nodes with one request after all when it cannot be sure of that (a widened read, more nodes than the limit of reads, a node that journeys name under two types, a read that fails, a node that is found neither way); the OAuth 2.0 clients are listed whole, as a scan lists them, and the clients the id can name are evaluated. The checks are then evaluated by the engine of the scan over what was read, so a finding is the one that a full scan makes, with the id, fingerprint, risk, evidence and mitigation that the scan gives it (a longer id when another finding shares the short one), and its status is the one that the identity of the finding has in the baseline that was given. The result says that it is scoped and never makes a baseline or a record resolved: a run over some subjects says nothing about the others. An id that names nothing is `not-found` after the lists were read, and never leads to a scan. A baseline record is no evidence: a finding whose subject is gone is not found. The id and the realm are refused before anything is read when they cannot be an id or a realm, with a fixed sentence that holds nothing of what was typed; an empty `realm` is refused, because for a scan it means the default realm. `located.typed` repeats the first 40 characters of the typed id, quoted and escaped, as data, also when the id is refused, so that a secret that was pasted in the place of an id by mistake is repeated in them and the result is handled as the text that was typed is. A `timeoutMs` gives up on a list that is not done by then and makes the result incomplete; the library's own list of the clients then stops asking for pages at the next client, and a lister of your own that never calls the `keep` of its request is not stopped. The result says the profile in force, the evaluation day and whether it was previewed with `asOf`. Options that cannot be read, and layers that are not a list, make the call throw a `FrodoError`, as a scan does, while a `readRealms` or a lister that throws, rejects or is a hostile object only makes the result incomplete. `findingIds` of `scan` stays a filter of the findings of a scan and does not narrow what it reads.
   * @experimental
   * @param {string} id A finding id as a scan prints it, `SEC-<family>-<8 to 64 upper case hex digits>`
   * @param {SecurityFindOptions} options Profile, as-of day, realm, baseline, policy, layers, versions, failure threshold, date, source reader, listers, realms and time limit
   * @returns {Promise<SecurityFindResult>} a promise resolving to the status, the findings with their baseline status, the scope and the coverage of the search, and what was located
   * @throws {FrodoError} if an option is not usable (an unknown or invalid profile, an as-of day before today, an unknown risk in failOn, a baseline that is not usable, an invalid policy, unusable versions or layers); an id or a realm that cannot be searched is a refused result, not an error
   */
  find(id: string, options?: SecurityFindOptions): Promise<SecurityFindResult>;
  /**
   * Resolve the complete description of a finding.
   * @param {SecurityFinding} finding A finding returned by a scan
   * @returns {SecurityFinding} an independent copy of the finding, including its mitigation plans (one for each level that applies to it, in the order of the levels)
   */
  describe(finding: SecurityFinding): SecurityFinding;
  /** Catalogue loading, validation and status operations. */
  checks: SecurityChecks;
  /** Pure baseline comparison and acknowledgement operations. */
  baseline: SecurityBaselines;
  /** Planning of mitigations on live data. Nothing is written. */
  mitigate: SecurityMitigations;
};

export interface ScanSecurityOptions {
  /**
   * The profile in force: the id of a bundled profile (`nist`, `pqc-strict`)
   * or a profile document; `nist` when left out. An unknown or invalid profile
   * refuses the scan.
   * @experimental
   */
  profile?: SecurityProfileInput;
  /**
   * Preview the dated risks and acceptance expiry of a day, `YYYY-MM-DD`,
   * today or later: the report says `preview` and has no `nextBaseline`.
   * @experimental
   */
  asOf?: string;
  /** The realm to scan; `alpha`, `/alpha` and `/alpha/` are the same realm. Defaults to the deployment's default realm. Refused when `components` does not include `am`: the other components have no realm. */
  realm?: string;
  /**
   * The components to cover: `am`, `idm`, `cloud`. All of them when it is left
   * out. The list is copied once; it must not be empty and must name only
   * components that exist.
   * @experimental
   */
  components?: SecurityComponent[];
  checks?: string[];
  families?: string[];
  /** Keep only the findings with these ids in the report. A filter of what the scan made: the scan still reads every source of every check. To look one finding up by its id without a scan, use `find`. */
  findingIds?: string[];
  policy?: Record<string, unknown>;
  layers?: SecurityCatalogueInput[];
  baseline?: SecurityBaseline | null;
  /** The lowest risk that fails a scan; one of the six risks, default `high`. */
  failOn?: SecurityRisk;
  strictCatalogue?: boolean;
  pruneBaseline?: boolean;
  /** Runtime versions; `lib` is required when this is given. Defaults to the running library. */
  versions?: SecurityVersions;
  /**
   * What today is, the current time when left out: for tests and replays. A
   * past time gives the risks of that day with a baseline that would be
   * written, so a command or a pipeline does not pass it; `asOf` previews a
   * later day.
   */
  now?: Date;
  readSource?: SecuritySourceReader;
}

/** The options that plan the mitigation of findings. */
export interface PlanSecurityMitigationOptions {
  /** The value of each parameter of a mitigation, by check id and parameter name; a parameter left out has its default. Pass the values that the scan was made with. */
  params?: Record<string, Record<string, unknown>>;
  /** The realm of the findings. When it is given it must be the realm of every finding, or the call throws; the realm is otherwise taken from the findings. */
  realm?: string;
  /** The policy overrides; pass the policy that the scan was made with. */
  policy?: Record<string, unknown>;
  /** The profile; pass the profile that the scan was made with, its policy values included. */
  profile?: SecurityProfileInput;
  /** The customer layers; pass the layers that the scan was made with, or the findings of a layer come back `refused`. */
  layers?: SecurityCatalogueInput[];
  /** Runtime versions; `lib` is required when this is given. Defaults to the running library. */
  versions?: SecurityVersions;
  readSource?: SecuritySourceReader;
  /**
   * The level to plan, for every finding of the call: a whole number from 1 to 5, or the text `hard-stop`, which is the level
   * of the check that is the hard stop. Level 1 when it is left out, and never another level: a finding that has no plan at the
   * level that was asked for is refused, with the levels that it has. The hard stop is asked for by its word and never by its
   * number: a number that names the level that is the hard stop of a check is refused with a fixed text. Anything else is an
   * error, raised before anything is read.
   */
  level?: number | 'hard-stop';
}

/**
 * The options that apply the mitigation of findings: what a plan is made from,
 * what the caller approved, and where the journal of the changes goes. The
 * source is read by the library itself, so there is no `readSource`.
 *
 * @experimental
 */
export interface ApplySecurityMitigationOptions extends Omit<
  PlanSecurityMitigationOptions,
  'readSource'
> {
  /** What the caller approved, one entry for each finding it approved: a finding without an approval is refused. */
  approvals?: SecurityWriteApproval[];
  /** The journal that the caller holds, or `null` for a new one. It is checked before anything else. */
  journal?: SecurityJournal | null;
  /**
   * Required: a write is never made without a place for its journal. It is
   * called with the whole next journal, and awaited, before each write (the
   * entry of the write is `pending` in it) and after it (the entry says how it
   * went). When it rejects or throws before a write, that write is not made.
   * The library never reads or writes a file: this is where the caller stores
   * the journal.
   */
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
}

/**
 * The options that revert changes that a journal records.
 *
 * @experimental
 */
export interface RevertSecurityMitigationOptions {
  /** The journal that holds the entries to revert. It is checked before anything else. */
  journal: SecurityJournal;
  /** Revert the entries of this run. */
  run?: string;
  /** Revert the entries of these findings (within the run, when a run is given). At least one of `run` and `findingIds` is required. */
  findingIds?: string[];
  /** The realm that the call is for: an entry of another realm is refused, and nothing is requested for it. When it is left out, it is the default realm of the deployment, as for a scan and a plan. `alpha`, `/alpha` and `/alpha/` are one realm; text that is not a realm name is refused. */
  realm?: string;
  /**
   * Required, as for applying: a write is never made without a place for its
   * journal. It is called with the whole next journal, and awaited, before each
   * write and after it. When it rejects or throws before a write, that write
   * is not made.
   */
  saveJournal: (next: SecurityJournal) => void | Promise<void>;
}

/**
 * What became of one finding when its mitigation was applied, or of one entry
 * of a journal when it was reverted. One result for each, in the order of the
 * input.
 *
 * @experimental
 */
export interface SecurityWriteResult {
  /** The id of the finding. */
  findingId: string;
  /** What became of it: one of the words of {@link SecurityWriteResultStatus}. */
  status: SecurityWriteResultStatus;
  /** Why nothing was written, or what went wrong. A fixed text that names no value of the configuration. For a `failed` write it ends with what the platform answered, when it answered: the HTTP status and its message, on one line, cut and with secrets masked, such as `The platform did not take the change (HTTP 400: Invalid attribute specified)`; the message is the platform's own text and may name a part of the configuration. */
  reason?: string;
  /** The levels that the finding has a plan for (the level, whether it is the hard stop, and the strategy of each, and no value); present when the finding was refused because it has no plan at the level that was asked for, or because that level is the hard stop, which is asked for by its word. */
  levels?: SecurityMitigationLevel[];
  /** The journal entry of the write, in the state it ended in; present when an entry was made (apply) or selected (revert). */
  entry?: SecurityJournalEntry;
  /** The paths where the read-back differs from what was expected: names only, never values. Present when the status is `unexpected`, and then empty when the object is as expected but the finding is still there. */
  differences?: string[];
}

/**
 * The checks whose records a comparison may say are gone. A journey can be
 * reported by another journey check than before, so that the records of the
 * bundled journey checks are judged only when every one of them that applies
 * ran: one that the caller left out, or that failed, could be the one that
 * reports the journey now.
 */
function securityResolvableChecks(
  checks: SecurityCheck[],
  evaluated: string[],
  deployment: SecurityDeployment
): string[] {
  const journeys = new Set(
    checks
      .filter(
        (check) =>
          check.read === 'journeys' &&
          (check.origin ?? 'frodo') === 'frodo' &&
          check.applies.deployments.includes(deployment)
      )
      .map((check) => check.id)
  );
  const ran = new Set(evaluated);
  return [...journeys].every((id) => ran.has(id))
    ? evaluated
    : evaluated.filter((id) => !journeys.has(id));
}

/**
 * For each later day on which findings rise, how many of them rise to what: from
 * the dates of the check of each finding, the earliest day first.
 */
function securityUpcomingSteps(
  findings: SecurityFinding[],
  checks: SecurityCheck[]
): SecurityUpcomingStep[] {
  const rises = new Map(
    checks.map((check) => [
      check.id,
      (securityOwnMember(check, 'riskDates') as SecurityCheck['riskDates'])
        ?.rises ?? [],
    ])
  );
  const steps = new Map<string, SecurityUpcomingStep>();
  for (const finding of findings) {
    if (!securityOwnMember(finding, 'schedule')) continue;
    for (const { on, risk } of rises.get(finding.check) ?? []) {
      const key = `${on} ${risk}`;
      const step = steps.get(key) ?? { on, risk, findings: 0 };
      step.findings++;
      steps.set(key, step);
    }
  }
  return [...steps.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, step]) => step);
}

/**
 * Scan one realm with declarative checks and explicit source coverage. The host of the connection goes into the environment of the
 * report and of the baseline that the scan makes, without its user info: a host typed as `https://user:password@host/am` shows as
 * `https://host/am`, and a host without user info is written as it is.
 */
export async function scanSecurity({
  realm,
  components,
  checks: checkIds,
  families,
  findingIds,
  policy: policyOverride,
  layers = [],
  baseline = null,
  failOn = 'high',
  strictCatalogue = false,
  pruneBaseline = false,
  versions,
  now = new Date(),
  readSource,
  profile,
  asOf,
  state,
}: ScanSecurityOptions & { state: State }): Promise<SecurityScanReport> {
  assertSecurityRisk(failOn, 'failOn');
  // The layers are read once, here: the copy is what is loaded, declared and counted.
  const layersCopy = copyOfSecurityLayers(layers);
  // The selection is copied once; the list that comes back is the one used.
  const selected = resolveSecurityComponents(components);
  // Without the component `am` there is no realm to scan, so one cannot be named.
  if (!selected.includes('am') && realm !== undefined && realm !== null)
    throw new FrodoError(REALM_WITHOUT_AM);
  // A baseline that cannot be used is refused before the first source is read.
  if (baseline !== undefined && baseline !== null)
    validateSecurityBaseline(baseline);
  const {
    deployment,
    targetRealm,
    runtimeVersions,
    policy,
    loaded,
    evaluatedOn,
    preview,
    readAt,
  } = prepareSecurity({
    realm,
    policy: policyOverride,
    layers: layersCopy,
    versions,
    profile,
    asOf,
    now,
    state,
  });
  const selectedChecks = loaded.checks.filter(
    (check) =>
      (!checkIds || checkIds.includes(check.id)) &&
      (!families ||
        families.some(
          (family) => family.toUpperCase() === check.family.toUpperCase()
        ))
  );
  // the realm of the scan: only a scan of the component `am` has one
  const scanRealm = selected.includes('am') ? targetRealm : undefined;
  // the checks that this scan covers; a check that has no component stays, and is reported as unreadable by the engine
  const coveredChecks = selectedChecks.filter((check) => {
    const component = securityComponentOfSource(check.read);
    return component === undefined || selected.includes(component);
  });
  const declaredChecks = declaredSecurityChecks(layersCopy);
  const knownIds = new Set(loaded.checks.map((check) => check.id));
  for (const entry of loaded.notLoaded) knownIds.add(entry.id);
  for (const entry of loaded.disabled) knownIds.add(entry.id);
  for (const id of loaded.profile.notRun) knownIds.add(id);
  const knownFamilies = new Set(
    declaredChecks
      .filter((check) => typeof check?.family === 'string')
      .map((check) => check.family.toUpperCase())
  );
  const unknown = [
    ...(checkIds ?? []).filter((id) => !knownIds.has(id)),
    ...(families ?? []).filter(
      (family) => !knownFamilies.has(family.toUpperCase())
    ),
  ];
  if (unknown.length)
    throw new FrodoError(
      `Unknown security check or family: ${unknown.join(', ')}`
    );
  let secretLabelsUnknown: number | undefined;
  const sourceReader =
    readSource ??
    createSecuritySourceReader({
      realm: scanRealm,
      state,
      now: readAt,
      onUnknownSecretLabels: (count) => {
        secretLabelsUnknown = count;
      },
    });
  try {
    const evaluated = await runSecurityChecks({
      checks: selectedChecks,
      policy,
      deployment,
      realm: scanRealm,
      components: selected,
      readSource: sourceReader,
      only: checkIds ?? null,
      // what was read about each finding, and about each record of the baseline that may be gone: what tells the two apart
      subjects: true,
      gone: securityBaselineGoneSubjects(baseline, {
        components: selected,
        realm: scanRealm,
      }),
    });
    const compared = compareSecurityBaseline(evaluated.findings, {
      // a journey check that the profile leaves out did not run either
      evaluatedChecks: securityResolvableChecks(
        [
          ...loaded.checks,
          ...BUILTIN_SECURITY_CATALOGUE.checks.filter((check) =>
            loaded.profile.notRun.includes(check.id)
          ),
        ],
        evaluated.evaluatedChecks,
        deployment
      ),
      subjects: evaluated.subjects,
      realm: scanRealm,
      components: selected,
      baseline,
      now: readAt,
      failOn,
      prune: pruneBaseline,
      metadata: {
        environment: {
          alias: state.getAlias(),
          host: removeUserInfo(state.getHost()),
          deployment,
          realms: scanRealm === undefined ? [] : [scanRealm],
          components: selected,
        },
        tool: {
          frodoLib: runtimeVersions.lib,
          frodoCli: runtimeVersions.cli,
          catalogue: {
            version: BUILTIN_SECURITY_CATALOGUE.catalogue,
            layers: loaded.layers,
          },
        },
        profile: { id: loaded.profile.id, sha256: loaded.profile.sha256 },
        policySha256: createHash('sha256')
          .update(JSON.stringify(policy))
          .digest('hex'),
      },
    });
    const comparedFindings = findingIds?.length
      ? compared.findings.filter((finding) => findingIds.includes(finding.id))
      : compared.findings;
    const byStatus = Object.fromEntries(
      Object.keys(compared.summary).map((status) => [status, 0])
    ) as SecurityScanReport['summary']['byStatus'];
    if (!findingIds?.length)
      for (const status of ['resolved', 'withdrawn', 'superseded'] as const)
        byStatus[status] = compared.summary[status];
    for (const finding of comparedFindings) byStatus[finding.status]++;
    const byRisk: SecurityScanReport['summary']['byRisk'] = {};
    for (const finding of comparedFindings)
      byRisk[finding.risk] = (byRisk[finding.risk] ?? 0) + 1;
    const sourcesNotApplicable: SecuritySourceNotApplicable[] = [];
    for (const entry of evaluated.notApplicable) {
      const existing = sourcesNotApplicable.find(
        (source) => source.source === entry.source
      );
      if (existing) existing.checks.push(entry.check);
      else
        sourcesNotApplicable.push({
          source: entry.source,
          reason: entry.reason,
          checks: [entry.check],
        });
    }
    const incomplete =
      evaluated.unreadable.length > 0 ||
      (strictCatalogue &&
        (loaded.notLoaded.length > 0 || loaded.problems.length > 0));
    const exitCode = incomplete
      ? 2
      : comparedFindings.some((finding) => finding.fails)
        ? 1
        : 0;
    return {
      schema: 1,
      tool: runtimeVersions,
      evaluatedOn,
      preview,
      profile: loaded.profile,
      upcoming: securityUpcomingSteps(comparedFindings, loaded.checks),
      environment: {
        host: removeUserInfo(state.getHost()),
        deployment,
        realms: scanRealm === undefined ? [] : [scanRealm],
        components: selected,
      },
      catalogue: {
        version: BUILTIN_SECURITY_CATALOGUE.catalogue,
        source: layersCopy.length ? 'bundled+custom' : 'bundled',
        layers: loaded.layers,
        notLoaded: loaded.notLoaded,
        problems: loaded.problems,
        disabled: loaded.disabled,
        overridden: loaded.overridden,
        policyChanged: securityPolicyChanges(policy),
      },
      notApplicable: evaluated.notApplicable,
      coverage: {
        checksRun: evaluated.checksRun,
        checksNotLoaded: loaded.notLoaded.filter(
          (entry) => entry.scope === 'check'
        ).length,
        checksSkipped: evaluated.skipped,
        sourcesUnreadable: evaluated.unreadable,
        advisoryOnly:
          coveredChecks.length -
          evaluated.checksRun -
          evaluated.notApplicable.length,
        checksDisabled: loaded.disabled.length,
        checksOverridden: loaded.overridden.length,
        checksNotApplicable: evaluated.notApplicable.length,
        sourcesNotApplicable,
        ...(secretLabelsUnknown === undefined ? {} : { secretLabelsUnknown }),
      },
      summary: {
        total: comparedFindings.length,
        byRisk,
        byStatus,
      },
      findings: comparedFindings,
      gone: findingIds?.length ? [] : compared.gone,
      multipleWays: findingIds?.length
        ? compared.multipleWays.filter((id) => findingIds.includes(id))
        : compared.multipleWays,
      failOn,
      exitCode,
      deploymentValidated: deployment === 'cloud',
      // a preview writes nothing
      ...(preview ? {} : { nextBaseline: compared.nextBaseline }),
    };
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(
      scanRealm === undefined
        ? 'Error scanning security configuration'
        : `Error scanning security configuration in ${scanRealm}`,
      error
    );
  }
}

/**
 * What the methods that take findings check first: the findings are a list of
 * findings (each with a text `id`, `check` and `realm`), they are of one realm,
 * and it is the realm that was asked for, if one was. Returns the canonical
 * realm, or `undefined` for no findings. The verb says which method asked. A
 * plan only reads and keeps its messages; a call that writes checks more and
 * says less: the realm of a finding must be a realm name (it becomes part of a
 * request path), and no message holds a realm that the caller wrote.
 */
function realmOfFindings(
  findings: SecurityFinding[],
  realm: string | undefined,
  verb: 'plan' | 'apply'
): string | undefined {
  if (!Array.isArray(findings))
    throw new FrodoError(`The findings to ${verb} are not a list`);
  for (const [position, finding] of findings.entries()) {
    // the realm is the finding's own member: a prototype gives no finding one
    const own = finding ? securityOwnMember(finding, 'realm') : undefined;
    if (
      !finding ||
      typeof finding !== 'object' ||
      typeof finding.id !== 'string' ||
      typeof finding.check !== 'string' ||
      (own !== undefined && typeof own !== 'string') ||
      (verb === 'apply' && own !== undefined && securityRealmProblem(own))
    )
      throw new FrodoError(
        `The entry ${position} of the findings to ${verb} is not a finding`
      );
    // a finding that belongs to no realm is not read as one of the root realm,
    // and nothing is planned or written for it
    if (own === undefined)
      throw new FrodoError(
        `The entry ${position} of the findings to ${verb} belongs to no realm, and the mitigation of such a finding is not offered`
      );
  }
  if (!findings.length) return undefined;
  const realms = new Set(
    findings.map((finding) =>
      canonicalSecurityRealm(securityOwnMember(finding, 'realm') as string)
    )
  );
  if (realms.size > 1)
    throw new FrodoError(
      verb === 'apply'
        ? 'The findings are from more than one realm'
        : `The findings are from more than one realm: ${[...realms].join(', ')}`
    );
  const [findingsRealm] = realms;
  if (realm && canonicalSecurityRealm(realm) !== findingsRealm)
    throw new FrodoError(
      verb === 'apply'
        ? 'The realm is not the realm of the findings'
        : `The realm ${canonicalSecurityRealm(realm)} is not the realm of the findings (${findingsRealm})`
    );
  return findingsRealm;
}

/**
 * A plan that would be refused by `apply` for what the deployment does not hold (a writer's `requirement`) says so now,
 * with the same reason and with nothing to approve. `apply` asks again right before it writes. The answer of a writer
 * is asked once for the same changes.
 */
async function refuseUnmetRequirements(
  plans: SecurityWritePlan[],
  realm: string,
  state: State
): Promise<SecurityWritePlan[]> {
  const asked = new Map<string, Promise<string | undefined>>();
  const result: SecurityWritePlan[] = [];
  for (const plan of plans) {
    const writer =
      plan.status === 'ready' && plan.report?.strategy === 'assisted'
        ? createSecuritySourceWriter({ source: plan.source, realm, state })
        : undefined;
    let unmet: string | undefined;
    if (writer && !isSecurityElementSource(writer) && writer.requirement) {
      const changes = plan.writes
        .filter((write) => write.writes)
        .map((write) => ({ path: write.path as string, to: write.to }));
      const key = JSON.stringify([plan.source, changes]);
      if (!asked.has(key)) asked.set(key, writer.requirement(changes));
      unmet = await asked.get(key);
    }
    if (!unmet) {
      result.push(plan);
      continue;
    }
    const report = { ...plan.report! };
    delete report.preconditions;
    const refused: SecurityWritePlan = {
      ...plan,
      status: 'refused',
      writes: [],
      report,
      reason: unmet,
    };
    delete refused.writesDigest;
    delete refused.simulation;
    result.push(refused);
  }
  return result;
}

/** Plan the mitigation of findings of one realm on live data; nothing is written. */
export async function planMitigation({
  findings,
  params,
  realm,
  policy: policyOverride,
  layers,
  versions,
  readSource,
  level,
  profile,
  state,
}: PlanSecurityMitigationOptions & {
  findings: SecurityFinding[];
  state: State;
}): Promise<SecurityWritePlan[]> {
  // the level that is asked for, before anything else is looked at: level 1 when none is given
  const choice = securityLevelChoiceOf(level);
  const findingsRealm = realmOfFindings(findings, realm, 'plan');
  if (findingsRealm === undefined) return [];
  const { deployment, targetRealm, policy, loaded } = prepareSecurity({
    realm: findingsRealm,
    policy: policyOverride,
    layers,
    versions,
    profile,
    state,
  });
  const sourceReader =
    readSource ?? createSecuritySourceReader({ realm: targetRealm, state });
  try {
    const plans = await resolveSecurityWritePlans({
      findings,
      loaded,
      policy,
      deployment,
      realm: targetRealm,
      readSource: sourceReader,
      params,
      level: choice,
      readReferences: createSecurityReferenceReader({
        state,
        realm: targetRealm,
      }),
    });
    // with data of the caller nothing more is asked of the deployment: `apply` reads it all
    return readSource
      ? plans
      : await refuseUnmetRequirements(plans, targetRealm, state);
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(
      `Error planning security mitigations in ${targetRealm}`,
      error
    );
  }
}

/** A copy of caller data made with `structuredClone`, or the error that says it cannot be read: a value that cannot be cloned (a proxy, a function, a getter that throws) is refused before the first request; a getter that does not throw is read once and its value is used; a `Date`, a `Map` or an instance of a class is copied and accepted. */
function copyOfCallerData<T>(value: T, what: string): T {
  try {
    return structuredClone(value);
  } catch {
    throw new FrodoError(`${what} cannot be read`);
  }
}

/**
 * A copy of a record that a caller handed over (the parameters, the policy):
 * an object that holds members, copied once. Anything else (a list, a date, a
 * number, `null`) is refused with a fixed text, and so is data that cannot be read.
 */
function copyOfCallerRecord<T>(value: T, what: string, notARecord: string): T {
  const copy = copyOfCallerData(value, what);
  if (
    copy === null ||
    typeof copy !== 'object' ||
    Object.prototype.toString.call(copy) !== '[object Object]'
  )
    throw new FrodoError(notARecord);
  return copy;
}

/**
 * A copy of a list that a caller handed over: that it is a list is asked
 * inside the guard, since a revoked proxy throws when it is asked.
 */
function copyOfCallerList<T>(value: T, what: string, notAList: string): T {
  let isList: boolean;
  try {
    if (types.isProxy(value)) throw new Error('a proxy');
    isList = Array.isArray(value);
  } catch {
    throw new FrodoError(`${what} cannot be read`);
  }
  if (!isList) throw new FrodoError(notAList);
  return copyOfCallerData(value, what);
}

/** The members of a finding that a call that writes reads. */
const FINDING_MEMBERS = ['id', 'check', 'realm', 'fingerprint'] as const;
/** The members of an approval that a call that writes reads. */
const APPROVAL_MEMBERS = ['findingId', 'writesDigest'] as const;

/**
 * Copy the members that the library reads of each object of a list that a
 * caller handed over, and nothing else of them. A member counts when the object
 * has it itself, as an enumerable data property: one that it only inherits
 * (from a class, or from a polluted `Object.prototype`) is a member that is not
 * there, and a getter is never called, so the list cannot be read. A member
 * that is not text is a member that is not there. An entry that is not an
 * object is `undefined`. The copy holds each member as it was read, once, in an
 * object that inherits nothing, so what is checked is what is used. A list that
 * cannot be read is an error with a fixed text: a proxy (refused whatever its
 * traps do), a hole, an entry that is a getter or is not enumerable, a length
 * that is not a length.
 */
function copyOfCallerObjects<Name extends string>(
  list: unknown,
  names: readonly Name[],
  what: string,
  notAList: string
): (Record<Name, string | undefined> | undefined)[] {
  let isList: boolean;
  try {
    // a revoked proxy throws when it is asked what it is, so a proxy is asked first
    if (types.isProxy(list)) throw new Error('a proxy');
    isList = Array.isArray(list);
  } catch {
    throw new FrodoError(`${what} cannot be read`);
  }
  if (!isList) throw new FrodoError(notAList);
  try {
    const entries = list as unknown[];
    const length = entries.length;
    if (!Number.isSafeInteger(length) || length < 0)
      throw new Error('not a length');
    const copy: (Record<Name, string | undefined> | undefined)[] = [];
    for (let position = 0; position < length; position++) {
      const slot = Object.getOwnPropertyDescriptor(entries, position);
      // a hole, a getter in the list, or an entry that is not an enumerable data property
      if (
        slot === undefined ||
        !Object.hasOwn(slot, 'value') ||
        slot.enumerable !== true
      )
        throw new Error('not a datum');
      const item: unknown = slot.value;
      if (types.isProxy(item)) throw new Error('a proxy');
      if (item === null || typeof item !== 'object') {
        copy.push(undefined);
        continue;
      }
      const members = Object.create(null) as Record<Name, string | undefined>;
      for (const name of names) {
        const member = Object.getOwnPropertyDescriptor(item, name);
        if (member === undefined) {
          members[name] = undefined;
          continue;
        }
        // a getter is never called
        if (!Object.hasOwn(member, 'value')) throw new Error('not a datum');
        members[name] =
          member.enumerable === true && typeof member.value === 'string'
            ? member.value
            : undefined;
      }
      copy.push(members);
    }
    return copy;
  } catch {
    throw new FrodoError(`${what} cannot be read`);
  }
}

/**
 * The options of a call as the library reads them: the members that the caller
 * gave, copied once into an object that inherits nothing (so that a polluted
 * `Object.prototype` supplies none of them), and then the members that the
 * library fixes (`findings`, `state`), which replace any member of the same
 * name of the caller. A getter of the options is read once; one that throws, and
 * a proxy that throws, are a refusal with a fixed text, never the error of the
 * caller.
 */
function optionsOfCall<O, F extends object>(options: O, fixed: F): O & F {
  const copy = Object.create(null) as O & F;
  try {
    Object.assign(copy, options);
  } catch {
    throw new FrodoError('The options cannot be read');
  }
  return Object.assign(copy, fixed);
}

/** The sentence that refuses a realm when the components do not include the one that has realms. */
const REALM_WITHOUT_AM =
  'A realm was given, but the components do not include am, the only component that has realms';

const NO_JOURNAL_HOOK =
  'A journal hook (saveJournal) is required: a write is never made without a place for its journal';
const NOT_A_REALM = 'The realm is not a realm name';

/**
 * What {@link prepareWriteCall} works from. Every member is named, with
 * `undefined` for the one that the call does not have: the function reads each
 * of them from the object it is given, so a member that is left out would be
 * read through `Object.prototype`.
 */
interface WriteCallOptions {
  realm: string | undefined;
  policy: Record<string, unknown> | undefined;
  profile: SecurityProfileInput | undefined;
  layers: SecurityCatalogueInput[] | undefined;
  versions: SecurityVersions | undefined;
  state: State;
}

/**
 * What prepares a call that writes: {@link prepareSecurity}, with a fixed text
 * for what is not an error of the library (an option of the wrong type) and
 * for what could hold what the caller wrote (the versions, the cause of an
 * invalid policy). What it is given is data that was copied before: a list of
 * layers, a policy, versions.
 */
function prepareWriteCall({
  realm,
  policy,
  profile,
  layers,
  versions,
  state,
}: WriteCallOptions) {
  try {
    resolveSecurityVersions(versions);
  } catch {
    // the library words that say which version is wrong show it
    throw new FrodoError('The versions are not usable');
  }
  try {
    return prepareSecurity({
      realm,
      policy,
      profile,
      layers,
      versions,
      quiet: true,
      state,
    });
  } catch (error) {
    // the text of the library and not its cause, which can hold a key of the policy
    if (error instanceof FrodoError) throw new FrodoError(error.message);
    throw new FrodoError('An option of the call is not usable');
  }
}

/** Apply the mitigation of findings of one realm; the seams are for tests only. */
export async function applyMitigation(
  {
    findings,
    approvals = [],
    journal = null,
    saveJournal,
    params,
    realm,
    policy: policyOverride,
    layers,
    versions,
    level,
    profile,
    state,
  }: ApplySecurityMitigationOptions & {
    findings: SecurityFinding[];
    state: State;
  },
  internals?: SecurityWriteInternals
): Promise<SecurityWriteResult[]> {
  // the level that is asked for, before anything else is looked at: level 1 when none is given, and never another
  const choice = securityLevelChoiceOf(level);
  if (typeof saveJournal !== 'function') throw new FrodoError(NO_JOURNAL_HOOK);
  // the journal first, and as data: what is checked is what is used
  const held: SecurityJournal =
    journal === null
      ? { schema: 1, entries: [] }
      : copyOfCallerData(journal, 'The security journal');
  validateSecurityJournal(held);
  const approved = copyOfCallerObjects(
    approvals,
    APPROVAL_MEMBERS,
    'The approvals',
    'The approvals are not a list'
  ).filter((approval) => approval !== undefined) as SecurityWriteApproval[];
  const asked = copyOfCallerObjects(
    findings,
    FINDING_MEMBERS,
    'The findings',
    'The findings to apply are not a list'
  ) as SecurityFinding[];
  if (realm !== undefined && securityRealmProblem(realm))
    throw new FrodoError(NOT_A_REALM);
  const findingsRealm = realmOfFindings(asked, realm, 'apply');
  if (findingsRealm === undefined) return [];
  const parameters =
    params === undefined
      ? undefined
      : copyOfCallerRecord(
          params,
          'The parameters',
          'The parameters are not an object'
        );
  const policyAsked =
    policyOverride === undefined
      ? undefined
      : copyOfCallerRecord(
          policyOverride,
          'The policy',
          'The policy is not an object'
        );
  const layersAsked =
    layers === undefined
      ? undefined
      : copyOfCallerList(layers, 'The layers', 'The layers are not a list');
  const versionsAsked =
    versions === undefined
      ? undefined
      : copyOfCallerData(versions, 'The versions');
  const profileAsked =
    profile === undefined
      ? undefined
      : copyOfCallerData(profile, 'The profile');
  const { deployment, targetRealm, runtimeVersions, policy, loaded } =
    prepareWriteCall({
      realm: findingsRealm,
      policy: policyAsked,
      profile: profileAsked,
      layers: layersAsked,
      versions: versionsAsked,
      state,
    });
  try {
    return await applySecurityMitigations(
      {
        findings: asked,
        loaded,
        policy,
        deployment,
        realm: targetRealm,
        versions: {
          lib: runtimeVersions.lib,
          catalogue: BUILTIN_SECURITY_CATALOGUE.catalogue,
        },
        params: parameters,
        level: choice,
        approvals: approved,
        journal: held,
        saveJournal,
        state,
      },
      internals
    );
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError(
      `Error applying security mitigations in ${targetRealm}`,
      error
    );
  }
}

/** Revert the changes that a journal records; the seams are for tests only. */
export async function revertMitigation(
  {
    journal,
    run,
    findingIds,
    realm,
    saveJournal,
    state,
  }: RevertSecurityMitigationOptions & { state: State },
  internals?: SecurityWriteInternals
): Promise<SecurityWriteResult[]> {
  if (typeof saveJournal !== 'function') throw new FrodoError(NO_JOURNAL_HOOK);
  const held = copyOfCallerData(journal, 'The security journal');
  validateSecurityJournal(held);
  if (realm !== undefined && securityRealmProblem(realm))
    throw new FrodoError(NOT_A_REALM);
  // the realm of the call: the one that was asked for, else the default realm
  // of the deployment, as for a scan and a plan. An entry of any other realm
  // is refused: what an entry says is never enough to choose where to write.
  const { deployment, targetRealm, runtimeVersions, loaded } = prepareWriteCall(
    {
      realm,
      policy: undefined,
      profile: undefined,
      layers: undefined,
      versions: undefined,
      state,
    }
  );
  try {
    return await revertSecurityMitigations(
      {
        journal: held,
        selector: copyOfCallerData({ run, findingIds }, 'The selector'),
        realm: targetRealm,
        loaded,
        deployment,
        versions: {
          lib: runtimeVersions.lib,
          catalogue: BUILTIN_SECURITY_CATALOGUE.catalogue,
        },
        saveJournal,
        state,
      },
      internals
    );
  } catch (error) {
    if (error instanceof FrodoError) throw error;
    throw new FrodoError('Error reverting security mitigations', error);
  }
}

/** Return an independent, complete finding description. */
export function describeSecurityFinding({
  finding,
}: {
  finding: SecurityFinding;
  state: State;
}): SecurityFinding {
  return structuredClone(finding);
}

/**
 * The options of a catalogue call as the loader takes them. The loader reads its
 * policy as the whole policy, so it gets the one that a scan would have, and
 * never the overrides of the caller alone.
 */
function catalogueCallOptions(
  options: LoadSecurityCatalogueOptions
): LoadSecurityCatalogueOptions {
  const versions = resolveSecurityVersions(options.versions);
  const layers = copyOfSecurityLayers(options.layers ?? []);
  const { profileData, policy } = securityCallPolicy({
    override: options.policy,
    profile: securityOwnMember(options, 'profile'),
    layers,
    versions,
  });
  return { ...options, versions, layers, policy, profile: profileData };
}

/** Load bundled and custom catalogue data without filesystem access. */
export function loadChecks({
  state,
  ...options
}: LoadSecurityCatalogueOptions & { state: State }): SecurityLoadedCatalogue {
  const loaded = loadSecurityCatalogue(catalogueCallOptions(options));
  // what is told of each level is what the library can do with it, on the
  // type of the deployment of the connection when there is one
  const deployment = state.getDeploymentType() as SecurityDeployment;
  return {
    ...loaded,
    checks: loaded.checks.map((check) => ({
      ...check,
      mitigation: check.mitigation.map((mitigation) => ({
        ...mitigation,
        strategy: securityStrategyOf({ check, mitigation, deployment }),
      })),
    })),
  };
}

/**
 * Validate catalogue definitions and run all loaded inline tests. A profile
 * that is given is validated too; it selects nothing, so that every check is
 * tested. The tests of a bundled check run with the shipped policy values, those
 * of a check of a customer layer with the policy of the call.
 */
export async function validateChecks({
  state,
  ...options
}: LoadSecurityCatalogueOptions & {
  state: State;
}): Promise<SecurityChecksValidationResult> {
  void state;
  const versions = resolveSecurityVersions(options.versions);
  const layers = copyOfSecurityLayers(options.layers ?? []);
  const { checks, namespaces } = securityLayerContext(layers);
  const profileProblems: string[] = [];
  let profilePolicy: Record<string, unknown> = {};
  try {
    profilePolicy = resolveSecurityProfile(
      securityOwnMember(options, 'profile'),
      { checks, namespaces, versions }
    ).policy;
  } catch (error) {
    if (!(error instanceof FrodoError)) throw error;
    profileProblems.push(error.message);
  }
  const policy = mergePolicy(options.policy, profilePolicy);
  const loaded = loadSecurityCatalogue({
    ...options,
    profile: undefined,
    layers,
    policy,
    versions,
    mode: 'author',
  });
  const problems = [
    ...profileProblems,
    ...loaded.problems,
    ...securityPolicyProblems(
      policy,
      policyDefaultsJson as Record<string, unknown>,
      { namespaces }
    ),
  ];
  const testResults: SecurityCheckTestResult[] = [];
  const shipped = mergePolicy(undefined);
  for (const check of loaded.checks) {
    // the inline tests of a bundled check state what it finds under the shipped
    // values: a stricter value of a profile or a policy would fail them
    const testPolicy = check.origin === 'custom' ? policy : shipped;
    // the levels with a script that a fixture simulated, and whether a fixture that expects a finding failed
    const simulatedLevels = new Set<number>();
    let findingFixtureFailed = false;
    for (const fixture of check.tests ?? []) {
      const result: SecurityCheckTestResult = {
        check: check.id,
        name: fixture.name,
        ok: false,
      };
      try {
        const { findings, unreadable } = await runSecurityChecks({
          checks: [check],
          policy: testPolicy,
          deployment: check.applies.deployments[0],
          readSource: () => structuredClone(fixture.data),
          params: { [check.id]: fixture.params ?? {} },
        });
        if (unreadable.length) {
          result.detail = unreadable[0].error;
        } else if (fixture.expect === 'none' && findings.length) {
          result.detail = `Expected no finding, got ${findings.length}`;
        } else if (fixture.expect === 'finding' && !findings.length) {
          result.detail = 'Expected a finding, got none';
        } else if (fixture.expectTo !== undefined) {
          const actual = securityFirstMitigationPlan(findings[0]).steps.find(
            (step) => step.writes
          )?.to;
          if (JSON.stringify(actual) !== JSON.stringify(fixture.expectTo))
            result.detail = `Unexpected first mitigation result: ${JSON.stringify(actual)}`;
        }
        if (!result.detail && fixture.expect === 'finding') {
          for (const finding of findings) {
            if (finding.origin !== check.origin)
              throw new Error('Finding origin does not match its check');
            if (
              check.origin === 'custom' &&
              !securityMitigationPlansOf(finding).every((plan) => plan.warning)
            )
              throw new Error('Custom mitigation plan has no warning');
            // every level of the check that has a script is simulated, on the
            // finding's plan for that level (a level that does not apply to
            // the data of this fixture has no plan here, and is simulated by a
            // fixture that it applies to: a level that no fixture applies to
            // is a problem of the check, said below)
            const entries = securityMitigationEntriesOf(check);
            for (const entry of entries) {
              if (entry.strategy === 'manual') continue;
              const levelPlan = securityMitigationPlansOf(finding).find(
                (candidate) => candidate.level === entry.level
              );
              if (!levelPlan) continue;
              simulatedLevels.add(entry.level);
              const simulated = await simulateSecurityMitigation({
                check,
                finding,
                level: entry.level,
                data: fixture.data,
                policy: testPolicy,
                deployment: check.applies.deployments[0],
                params: { [check.id]: fixture.params ?? {} },
              });
              if (!simulated.ok)
                throw new Error(
                  `${entries.length > 1 ? `Level ${entry.level}: ` : ''}Mitigation left ${simulated.remaining} findings; assertions ${simulated.assertsOk ? 'passed' : 'failed'}`
                );
            }
          }
        }
        result.ok = !result.detail;
      } catch (error) {
        result.ok = false;
        result.detail = error instanceof Error ? error.message : String(error);
      }
      if (fixture.expect === 'finding' && !result.ok)
        findingFixtureFailed = true;
      testResults.push(result);
    }
    // a level with a script that no fixture applies to was never simulated, and a level that is never simulated is not
    // proven to clear the finding: it is a problem of the check (the failed fixtures say why when one failed)
    if (!findingFixtureFailed)
      for (const entry of securityMitigationEntriesOf(check))
        if (entry.strategy !== 'manual' && !simulatedLevels.has(entry.level))
          problems.push(
            `${check.id}: level ${entry.level} has a script that no test of the check applies to, so it was not simulated`
          );
  }
  // a script alone does not make a check `assisted`: say it to the one who
  // writes a check, where the script is validated
  const unwritten = loaded.checks
    .filter(
      (check) =>
        check.origin === 'custom' &&
        check.mitigation.some((entry) => entry.strategy === 'assisted')
    )
    .map((check) => check.id);
  return {
    problems,
    notes: unwritten.length
      ? [
          `These checks of a customer layer have a script and read \`manual\`: ${unwritten.join(', ')}. Frodo writes only what is on its own list of writes, and never for a check of a customer layer: the script shows the change that a person makes by hand.`,
        ]
      : [],
    notLoaded: loaded.notLoaded,
    testResults,
    layers: loaded.layers,
    disabled: loaded.disabled,
    overridden: loaded.overridden,
    ok: problems.length === 0 && testResults.every((result) => result.ok),
  };
}

/** Read catalogue status without accessing a tenant. */
export function statusChecks({
  state,
  ...options
}: LoadSecurityCatalogueOptions & { state: State }): SecurityCatalogueStatus {
  void state;
  const call = catalogueCallOptions(options);
  const loaded = loadSecurityCatalogue(call);
  return {
    version: BUILTIN_SECURITY_CATALOGUE.catalogue,
    layers: loaded.layers,
    versions: call.versions,
    notLoaded: loaded.notLoaded,
    disabled: loaded.disabled,
    overridden: loaded.overridden,
    evaluatedOn: loaded.evaluatedOn,
    profile: loaded.profile,
  };
}

/** Compare findings with a baseline without file I/O. */
export function compareBaselines({
  findings,

  ...options
}: CompareSecurityBaselineOptions & {
  findings: SecurityFinding[];
  state: State;
}): ReturnType<typeof compareSecurityBaseline> {
  return compareSecurityBaseline(findings, options);
}

/** Accept one finding or a whole check in baseline data. */
export function acceptBaseline({
  baseline,

  ...options
}: AcceptSecurityBaselineOptions & {
  baseline: SecurityBaseline;
  state: State;
}): SecurityBaseline {
  return acceptSecurityBaseline(baseline, options);
}

export default (state: State): Security => ({
  // async: what is wrong with the options is a rejection, as for every other
  // refusal of the call; the options are copied into an object that inherits
  // nothing, so that no option is read from a prototype
  async scan(options: ScanSecurityOptions = {}) {
    return scanSecurity(optionsOfCall(options, { state }));
  },
  async find(id: string, options: SecurityFindOptions = {}) {
    return findSecurityFinding(optionsOfCall(options, { id, state }));
  },
  describe(finding: SecurityFinding) {
    return describeSecurityFinding({ finding, state });
  },
  checks: {
    load(options: LoadSecurityCatalogueOptions = {}) {
      return loadChecks({ ...options, state });
    },
    validate(options: LoadSecurityCatalogueOptions = {}) {
      return validateChecks({ ...options, state });
    },
    status(options: LoadSecurityCatalogueOptions = {}) {
      return statusChecks({ ...options, state });
    },
  },
  baseline: {
    compare(
      findings: SecurityFinding[],
      options: CompareSecurityBaselineOptions = {}
    ) {
      return compareBaselines({ findings, ...options, state });
    },
    accept(baseline: SecurityBaseline, options: AcceptSecurityBaselineOptions) {
      return acceptBaseline({ baseline, ...options, state });
    },
  },
  mitigate: {
    // async, like every call of this group: what is wrong with the options is
    // a rejection, as for every other refusal of the call
    async plan(
      findings: SecurityFinding[],
      options: PlanSecurityMitigationOptions = {}
    ) {
      return planMitigation(optionsOfCall(options, { findings, state }));
    },
    async apply(
      findings: SecurityFinding[],
      options: ApplySecurityMitigationOptions
    ) {
      return applyMitigation(optionsOfCall(options, { findings, state }));
    },
    async revert(options: RevertSecurityMitigationOptions) {
      return revertMitigation(optionsOfCall(options, { state }));
    },
  },
});
