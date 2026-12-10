#!/usr/bin/env node
/**
 * HK-FEATURE-08-MEALS — the semantic-boundary scan (the required exit gate) and the sibling-import scan.
 *
 *   node scripts-dev/meals-boundary-scan.cjs           human report, exit 1 on any finding
 *   node scripts-dev/meals-boundary-scan.cjs --json    the same as JSON
 *
 * It compares the working tree (tracked, staged and UNTRACKED files) with the certified baseline and enumerates, mechanically:
 *   A  new migrations                    expected: exactly the one F08 migration
 *   B  new durable domain types          expected: none; MealPlanEntry gains exactly `slot` and `status`
 *   C  new tables / durable collections  expected: none (no CREATE TABLE; the AppState root keys are unchanged)
 *   D  new sync kinds                    expected: none
 *   E  shared-file changes               every one mapped to a permitted reason by who could have made it; protected files untouched
 *   F  a second Meals durable model      expected: none (Recipe, Ingredient, PantryItem, GroceryList, MealIdea, ...)
 *   G  sibling imports                   expected: none, by import scan and by git ancestry
 *   H  the later-lane register is true   expected: no lane explains a change its own history did not make
 * A-D subtract what a registered later lane (LATER_FEATURES) is authorized to add; E-H hold every lane to its own changes.
 * A finding is a FAILURE: it needs an owner checkpoint, not a workaround.
 */
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
// The certified baseline this scan diffs against. Originally 14bd58ed3bdcb557ba308dfe2ecbc65253dba5e1 (the shared IR01 foundation
// every feature branch forked from), which is what Feature 08 was certified against on its own, isolated branch. Once merged into
// the Wave 2 integration line (integration/wave2-f01-f08), that same diff would also show every sibling feature's own history —
// not a boundary violation, just the wrong question. Re-pointed to the integration checkpoint immediately BEFORE F08 entered this
// line (W2I-F07, 38ab7f14d017146883a939339eb604607eff623b), so the scan asks exactly what integrating F08 changed — its own
// migration, its own MealPlanEntry fields (checks A/B need THIS exact baseline to see them as "new" at all) — the same question
// it always asked, now relative to where F08 actually landed. (Advancing this further, to the certified Wave 2 checkpoint after
// F08 merged, was tried and reverted: checks A/B then saw F08's own migration as pre-existing, not new, and failed for the wrong
// reason. The Wave 2 integrated hostile audit, AUDIT-W2-*, runs after F08 is already in the tree; its changes to files outside
// Meals' own lane are accounted for in SHARED below, each with its own AUDIT-W2-* reason.)
const BASE = '38ab7f14d017146883a939339eb604607eff623b';
const F08_MIGRATION = 'supabase/migrations/20260921160000_f08_meal_slot_and_status.sql';

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const gitOk = (...args) => {
  try {
    return { ok: true, out: git(...args) };
  } catch (error) {
    return { ok: false, out: String(error.stdout ?? '') };
  }
};
const atBase = (file) => gitOk('show', `${BASE}:${file}`).out;
const now = (file) => (fs.existsSync(path.join(ROOT, file)) ? fs.readFileSync(path.join(ROOT, file), 'utf8') : '');

/** Feature-owned paths: new files here are the feature itself. */
const OWNED = [
  /^src\/features\/meals\//, /^tests\/meals\//, /^tests\/fixtures\/meals\//, /^docs\/builds\/HK_FEATURE_08_/, /^scripts-dev\/meals-/,
  /^supabase\/tools\/f08-fingerprint\.mjs$/, /^supabase\/tools\/baselines\/f08-local-fingerprint\.json$/, /^supabase\/tests\/private-stack\.mjs$/,
  /^supabase\/tests\/77-meals-slot-status\.sql$/,
];

/** Shared files Feature 08 may change, each with the permitted reason it changes (MealPlanEntry / canonical task integration / tests / repair). */
const SHARED = [
  ['src/domain/state.ts', 'MealPlanEntry: the two authorized fields and the collection cap'],
  ['src/domain/meals.ts', 'MealPlanEntry: canonical actions, beside tasks.ts and events.ts (meal tasks wrap the canonical addTask)'],
  ['src/domain/sync/syncTypes.ts', 'MealPlanEntry: two column names registered for an existing kind'],
  ['src/domain/sync/projection.ts', 'MealPlanEntry: the projection sends the two columns'],
  ['src/domain/sync/apply.ts', 'MealPlanEntry: apply reads the two columns'],
  ['src/data/seed/demoHousehold.ts', 'MealPlanEntry: the typed demo literal supplies the new fields'],
  ['src/store/useHousehold.ts', 'MealPlanEntry lifecycle: archived entries no longer read as planned'],
  ['src/features/life/lifeStatus.ts', 'MealPlanEntry truth: the Life hub Meals row says only what the data supports'],
  ['app/gallery.tsx', 'MealPlanEntry truth: the internal gallery sample matches the Life row copy'],
  ['app/(app)/life/meals.tsx', 'the existing direct route: a thin file that passes navigation into the Meals component'],
  [F08_MIGRATION, 'MealPlanEntry: the one additive migration'],
  ['.gitattributes', 'MealPlanEntry: LF pin for the migration'],
  ['supabase/tests/run.mjs', 'test infrastructure: migration gate, fresh install, populated upgrade, f08 mode, private stack'],
  ['supabase/tests/journey-composition.mjs', 'test infrastructure: the meals journey and the served-database name'],
  ['supabase/tests/sync-integration.mjs', 'test infrastructure: the served-database name'],
  ['supabase/tests/journey-kids.mjs', 'W2I follow-up: the combined journeys path now runs Kids through the F08 private stack too, so its verification queries read STACK_DB instead of a hardcoded postgres'],
  ['supabase/tests/journey-home.mjs', 'W2I follow-up: same private-stack fix as journey-kids.mjs, for the same reason'],
  ['tests/support/legacyShapes.mjs', 'test infrastructure: typed literals and the v3 to v4 shape helper'],
  ['tests/support/richHousehold.mjs', 'test infrastructure: the meal literal carries the new fields'],
  ['tests/foundationAcceptance.test.mjs', 'test infrastructure: raw meal literal carries the new fields'],
  ['tests/foundationAcceptance3.test.mjs', 'test infrastructure: raw meal literal carries the new fields; AUDIT-W2-02 also added a regression test here (unrelated to Meals)'],

  // AUDIT-W2-* — the Wave 2 integrated hostile audit and repair pass, run after all of F01-F08 were already merged and
  // certified (a28bde2, the new BASE above). None of these are Meals changes; each fixes a real defect found by
  // attacking the INTEGRATED product as a whole, which is exactly the kind of cross-feature bug no single feature's
  // own isolated branch could have found. Listed here only because this scan's diff can no longer tell "F08 did this"
  // apart from "a later, unrelated commit on the same branch did this" once BASE sits after F08's own merge.
  ['src/domain/account/claim.ts', 'AUDIT-W2-05: cloudDisplayName\'s control-char regex was mis-ranged (\\x7F-\\xC2 instead of \\x7F-\\x9F) and silently stripped accented capitals like Á/Â from real names'],
  ['src/domain/oneMove.ts', 'AUDIT-W2-01: the One Move candidate pool never checked dependency blocking; a blocked task could be offered as the day\'s one recommended move'],
  ['src/features/today/model/mattersView.ts', 'AUDIT-W2-01: the same dependency-blocking gap in "What Matters Today"\'s due-today list'],
  ['src/domain/reasoning/attention.ts', 'AUDIT-W2-02: risk suppression treated ACKNOWLEDGED as ACCEPTED, contradicting the product\'s own ACKNOWLEDGED ≠ ACCEPTED boundary (already flagged by F07 as HK-INT-COPARENT-KIDS-ATTENTION-01, unresolved until this audit)'],
  ['src/features/systems/commands/responsibility.ts', 'AUDIT-W2-04: recordAnswer(\'accepted\') relied on accept()\'s stillNeedsMe default, which contradicts accept()\'s own doctrine comment ("accepting is not, by itself, proof the load left")'],
  ['src/domain/sync/applySupport.ts', 'AUDIT-W2-03: looksLikeInstant\'s regex was missing every backslash (/^d{4}-d{2}.../), so it never matched a real timestamp and sameCloudValue could miss two equal instants rendered differently'],
  ['src/domain/sync/pullEngine.ts', 'AUDIT-W2-06: a non-member row adopted as "ours coming home" left its pending create in the queue, replayed next cycle as a redundant CAS update on a row nothing had changed'],
  ['tests/claimDisplayName.test.mjs', 'AUDIT-W2-05 regression coverage'],
  ['tests/oneMove.test.mjs', 'AUDIT-W2-01 regression coverage'],
  ['tests/today/mattersBlocking.test.mjs', 'AUDIT-W2-01 regression coverage (new file)'],
  ['tests/systems/scenarios.lifecycle.test.mjs', 'AUDIT-W2-04 regression coverage'],
  ['tests/fixtures/systems/scenarios/J-responsibility.evidence.json', 'AUDIT-W2-04: regenerated via UPDATE_SYSTEMS_EVIDENCE=1 after the stillNeedsMe fix; reviewed, the diff is exactly that one field'],
  ['tests/sync/sameCloudValue.test.mjs', 'AUDIT-W2-03 regression coverage (new file)'],
  ['tests/hk-ir01/syncComposition.test.mjs', 'AUDIT-W2-06 regression coverage'],

  // STAGING-W2-* — the Wave 2 Staging certification pass, run after the integrated hostile audit. Not Meals changes;
  // listed here for the same reason the AUDIT-W2-* block above is.
  ['.env.example', 'STAGING-W2-01: documented the 5 Supabase/Google EXPO_PUBLIC_ vars src/config/supabase.ts already read but .env.example never listed, discovered while proving the app could bind to Staging'],
  ['README.md', 'STAGING-W2-03: added the Wave 2 engineering closeout Build Status section (F01-F08 integrated, audit/tests/Staging status, OAuth explicitly out of product-stage scope)'],
];

/**
 * LATER FEATURES ON THIS LINE. Wave 3 and Wave 4 features branch from the certified Wave 2 closeout (INTEGRATION_CHECKPOINTS), so
 * this scan — which diffs against a fixed pre-F08 base — sees THEIR migration, tables, collections and files as well. None of that is
 * a Meals change, and "a finding needs an owner checkpoint" was never meant to demand one for another feature's own lane. So a later
 * feature REGISTERS its lane here, exactly as the AUDIT-W2 block above registers the audit's files: the paths it owns, the durable
 * additions it is authorized to make, and each shared file it changes with its reason. The scan subtracts a registered lane and still
 * asks every Meals question of everything else. (Wave 3/4 integration: each feature adds its own entry; take the union.)
 */
const INTEGRATION_CHECKPOINTS = ['363e473fdf053547a21a41a67b7f62bd9aa2bcdf'];
/**
 * The F01-F13 integration (HK13-D11 in docs/audits/HK_F01_F13_DEFECT_LEDGER.md) found this register holding only F13: F09-F12 never
 * registered, so the integrated line failed the scan on other features' lanes. It registered them, and its own lane, and made the
 * accounting exact rather than trusting (see check E and check H below):
 *   - A change made on the Wave 2 line (BASE .. the checkpoint) is Meals-era: only a Meals-line reason (OWNED / SHARED) explains it,
 *     and a PROTECTED file must not have changed there at all. A change made AFTER the checkpoint was made by a later lane or the
 *     integration: only a later lane's reason explains it, so a Meals reason can no longer be misread as covering another feature's
 *     change, and PROTECTED ("no Meals reason ever touches these") no longer fails a file only a later feature changed.
 *   - A lane explains only what its own history changed: each `shared` entry is checked against the lane's branch (check H).
 *   - A lane may add sync kinds (F12 registers two by hand in CORE_SYNC_KINDS), and a registered lane's branch, once merged, is the
 *     integration line itself, not a sibling reaching HEAD.
 * Each lane's lists are taken from `git diff <checkpoint> <branch>`; the integration lane lists the files it holds in a version no
 * branch holds (a merge union, a reconciliation, or a repair). A later repair that touches another file must add it here.
 */
const LATER_FEATURES = [
  {
    id: 'HK-CODEX-V2-HOSTED-ISOLATION-20261113 (rollback-only Staging policy verification)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['supabase/blueprints/codex-v2-staging-isolation-20261113.sql', 'Exercise actual deployed ownership policies on pinned synthetic accounts inside a rolled-back transaction'],
      ['docs/handoffs/V2_CODEX_ACCOUNT_ISOLATION_20261113.md', 'Record positive and negative database policy evidence, rollback verification and explicit runtime limits'],
      ['docs/handoffs/evidence/V2_STAGING_ISOLATION_20261113.json', 'Retain sixteen actual hosted policy assertions and setup failures without private user data'],
    ],
  },
  {
    id: 'HK-CODEX-V2-RECOVERY-20261113 (isolated recovery lifecycle and real certification)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/platform/passwordRecoveryProvider.ts', 'Report transport/rate-limit failures honestly, invalidate earlier proof and clear disposed late sessions'],
      ['tests/passwordRecovery.test.mjs', 'Reproduce and verify transport, overlapping attempts, stale proof and disposal races without weakening existing guards'],
      ['tests/codex.recoveryJourney.test.mjs', 'Render the real recovery screen and adapter through retry, invalid proof, delayed update and sign-in return'],
      ['scripts-dev/v2-password-recovery-certification.mjs', 'Pin approved synthetic account identities and exercise shipping PKCE recovery with secret-free evidence'],
      ['scripts-dev/prepare-auth-recovery-config.ps1', 'Read-only Auth configuration preparation with explicit missing secure references and no settings writes'],
      ['docs/handoffs/V2_CODEX_AUTH_RECOVERY_20261113.md', 'Separate observed Staging failures, real Production recovery results and inaccessible configuration gates'],
      ['docs/handoffs/evidence/V2_RECOVERY_PRODUCTION_20261113.jsonl', 'Retain sanitized HTTP status and request evidence from approved Production synthetic recovery'],
    ],
  },
  {
    id: 'HK-CODEX-V2-UNCERTAINTY-20261113 (honest onboarding and cancelled extraction)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/data/catalog/onboardingOptions.ts', 'Offer a truthful undecided choice in onboarding'],
      ['src/domain/onboarding.ts', 'Keep undecided and concrete answers mutually exclusive'],
      ['src/features/onboarding/buildOperatingProfile.ts', 'Exclude undecided answers from inferred goals, strengths and pressures'],
      ['tests/codex.onboardingUncertainty.test.mjs', 'Prove uncertainty choices, persistence and honest profile generation'],
      ['tests/v2up.onboarding.test.mjs', 'Exercise the undecided option without inventing a specific first-step reason'],
      ['tests/operatingProfileIdentity.test.mjs', 'Assert neutral unknown identity without weakening specific-struggle reasoning guards'],
      ['supabase/functions/herkeys-ai/index.ts', 'Acknowledge uncertainty without provider invocation or fabricated evidence after auth and consent'],
      ['tests/aiConsentHandler.test.mjs', 'Exercise the real AI handler for unknown replies, narrative context and consent/output safeguards'],
      ['src/monetization/premiumTypes.ts', 'Allow extraction transport cancellation'],
      ['src/monetization/premiumRequestOwner.ts', 'Reject cancelled requests before HTTP and forward the signal to the installed SDK'],
      ['src/monetization/premiumServerClient.ts', 'Forward extraction cancellation and discard abort-ignoring responses'],
      ['src/monetization/PremiumStateProvider.tsx', 'Abort pending extractions when the account scope ends and retain late-answer fences'],
      ['src/features/smart-inbox/smartInboxEnhancer.ts', 'Propagate capture cancellation and keep local readings after abort'],
      ['src/features/talk-it-out/capture/coordinator.ts', 'Abort enhancement on household reset or owner transition'],
      ['tests/codex.captureCancellation.test.mjs', 'Exercise real coordinator reset during pending enhancement'],
      ['tests/v2up.b.review.test.mjs', 'Forward the real store subscription in hostile write-race wrappers; preserve every assertion'],
      ['tests/premium/transportAccountBoundary.test.mjs', 'Exercise preflight and in-flight cancellation through installed Supabase SDK'],
      ['tests/premium/clientProvider.test.mjs', 'Exercise account switch, caller abort and provider unmount with pending extraction'],
      ['tests/premium/smartInboxClient.test.mjs', 'Verify extraction signal propagation and suppression of cancelled answers'],
      ['scripts-dev/v2-staging-runtime-certification.mjs', 'Controlled synthetic Staging recovery, session and consent probes with secrets only in process memory'],
      ['docs/handoffs/V2_CODEX_CONTINUATION_20261113.md', 'Preserve owner checkpoint decisions, exact source authority, verification limits and continuation actions'],
    ],
  },
  {
    id: 'HK-CODEX-V2-CARRYFORWARD-20261113 (overload, privacy link and status accessibility)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/domain/oneMove.ts', 'Withdraw unfinished extra work when the day becomes overloaded while retaining completed history'],
      ['src/state/appStore.ts', 'Recheck the domain One Move rules on state transitions, preserving atomic persistence'],
      ['tests/oneMove.test.mjs', 'Update the superseded overload expectation and prove task preservation and restart durability'],
      ['src/features/account/DeleteAccountPanel.tsx', 'Use the shared owner-approved Privacy Policy document URL'],
      ['src/features/premium/PremiumHome.tsx', 'Announce new purchase and subscription-management notices on iOS'],
      ['src/features/today/SyncNotice.tsx', 'Announce sync attention changes on iOS without conditional hooks'],
      ['src/features/today/PersistenceNotice.tsx', 'Announce persistence failures on iOS while retaining Android live regions'],
      ['tests/codex.statusAnnouncements.test.mjs', 'Render actual shared status components for iOS and Android and check the legal URL'],
      ['tests/support/codexNoticePorts.mjs', 'Script external context hooks for actual status component tests'],
      ['docs/handoffs/V2_CODEX_REVENUECAT_20261113.md', 'Record live store/paywall evidence with commercial and native blockers stated precisely'],
    ],
  },
  {
    id: 'HK-CODEX-V2-LINKS-20261113 (pre-Router link guards)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['index.js', 'Install browser link safety before loading Expo Router'],
      ['package.json', 'Use the documented custom entry point for pre-Router safety initialization'],
      ['src/platform/incomingLinkSafety.ts', 'Shared bounded native URL decoder with no third-party parser'],
      ['src/platform/webLinkGuard.ts', 'Guard browser cold starts, history and fragments before Router parsing'],
      ['src/platform/systemLinks.ts', 'Share the safety predicate and accurately describe SDK 57 primary versus fallback parsing'],
      ['src/platform/googleIdentityOAuth.ts', 'Apply bounded input validation to the separate Google auth callback parser'],
      ['app/+native-intent.tsx', 'Fail closed on arbitrary native intent values and unexpected processing errors'],
      ['tests/codex.linkEntryPoints.test.mjs', 'Exercise real entry ordering, web guard, auth callbacks, valid redirects and installed SDK primary parsing'],
    ],
  },
  {
    id: 'HK-CODEX-V2-CONSENT-20261113 (AI choice management and account-bound legal save)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/platform/consentBackend.ts', 'Append only the AI decision; read the latest of each policy type without history truncation'],
      ['src/features/consent/AiConsentControl.tsx', 'Explicit consent review, grant and revoke with confirmed receipts and account-key lifetime'],
      ['src/features/consent/consentSummary.ts', 'Bound synchronous consent transport failures as well as rejected requests'],
      ['src/features/account/AccountStatusSection.tsx', 'Wire account-scoped AI choice management into Your Account'],
      ['src/features/consent/ConsentFlow.tsx', 'Fence pending mandatory consent saves by account lifetime; reset choices on account change'],
      ['tests/codex.aiConsentManagement.test.mjs', 'Exercise actual backend adapter and UI revocation, failures, latest receipts and account-key remount'],
      ['tests/consentRecovery.test.mjs', 'Hostile pending legal-save account transition and duplicate-submit regression'],
      ['docs/handoffs/V2_CODEX_BACKEND_DEPLOYMENTS_20261113.md', 'Record exact AI dependency patch deployments, checks and rollback without claiming full backend certification'],
    ],
  },
  {
    id: 'HK-CODEX-V2-ENGINEERING-20261113 (SDK 57 baseline repair)',
    branch: null,
    owned: [], migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['package.json', 'Align ten SDK 57 packages and patch reachable Zod advisory; preserve native core versions'],
      ['package-lock.json', 'Regenerate using npm 10; verify one expo-modules-core installation'],
      ['supabase/functions/herkeys-ai/index.ts', 'Patch server-side Zod to 4.6.7; no deployment implied'],
      ['.github/workflows/v2-integration-validation.yml', 'Run unchanged mandatory checks on Codex exact head and PRs to V2 convergence'],
      ['docs/handoffs/V2_CODEX_EXECUTION_20261113.md', 'Record verified baseline work and live observations separately from pending certification'],
    ],
  },
  {
    id: 'HK-MIG-01 (service table RLS and Premium denial contract)',
    branch: null,
    owned: [
      /^supabase\/migrations\/20261118040247_explicit_server_table_denials\.sql$/,
      /^supabase\/migrations\/20261118042005_premium_deactivated_denial\.sql$/,
    ],
    migrations: [
      'supabase/migrations/20261118040247_explicit_server_table_denials.sql',
      'supabase/migrations/20261118042005_premium_deactivated_denial.sql',
    ],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['.gitattributes', 'Pin the migration to LF'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register the service-table policy migration and its governance changes'],
      ['supabase/tests/migration-chain.mjs', 'Register the additive policy migration in the shared test chain'],
      ['supabase/tests/run.mjs', 'Load the existing Premium fixtures when the full local database runner reaches the Premium suites'],
      ['supabase/tests/82-premium-authorization.sql', 'Prove a deactivated account returns a denial without writing protected audit rows'],
      ['supabase/tests/83-premium-decision-ledger.sql', 'Pin both the ledger ownership policy and the restrictive active-account policy without subscription gating'],
      ['.github/workflows/v2-integration-validation.yml', 'Run the unchanged integration validation job on this repair branch'],
      ['tests/migrationChain.test.mjs', 'Require the new migration in the governed chain'],
      ['tests/premiumFeedback.test.mjs', 'Require catalog-only access in the reviewed service-table policy migration'],
    ],
  },
  {
    id: 'HK-DEL-20261113 (account deletion recovery delivery)',
    branch: null,
    owned: [/^supabase\/migrations\/20261114020529_account_deletion_recovery_delivery\.sql$/],
    migrations: ['supabase/migrations/20261114020529_account_deletion_recovery_delivery.sql'],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [],
  },
  {
    id: 'HK-CLAUDE-V2-ACTIVATION-20261113 (application activation, Google Calendar lifecycle and account-binding repairs, activation ledger)',
    // Parallel to the Codex RevenueCat lane: no src/monetization, RevenueCat or shared Premium server file. One additive, service-only
    // migration (HK-V2ACT-CAL-03: four nullable columns on calendar_oauth_states); no root collection, sync kind, RLS policy or grant.
    branch: null,
    owned: [/^supabase\/migrations\/20261113191332_calendar_oauth_authenticated_completion\.sql$/, /^supabase\/migrations\/20261113203431_provider_write_guard_definer\.sql$/],
    migrations: ['supabase/migrations/20261113191332_calendar_oauth_authenticated_completion.sql', 'supabase/migrations/20261113203431_provider_write_guard_definer.sql'],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/features/calendar/useGoogleCalendarBridge.ts', 'HK-V2ACT-CAL-01: apply provider answers only to the current account/day request; disconnect supersedes in-flight loads'],
      ['src/features/calendar/GoogleCalendarPanel.tsx', 'HK-V2ACT-CAL-02: a connection needing re-authorization can be removed with the existing confirmed Disconnect'],
      ['supabase/functions/calendar-data/index.ts', 'HK-V2ACT-CAL-02: delete the stored connection in every state, scoped to the caller, idempotent; no deployment implied'],
      ['supabase/functions/calendar-oauth/index.ts', 'HK-V2ACT-CAL-04: every callback failure returns to the app instead of a JSON page; no deployment implied'],
      ['tests/claude.v2act.calendarConnection.test.mjs', 'Execute the shipping calendar handlers and the real bridge/panel through stale, account, disconnect and failure races'],
      ['tests/support/v2actCalendarPorts.mjs', 'Controllable account and provider ports for the calendar bridge tests'],
      ['src/features/consent/ConsentFlow.tsx', 'HK-V2ACT-CONSENT-01: report a Terms/Privacy document that cannot be opened, fenced to the account; no consent wording or receipt changed'],
      ['src/features/consent/ConsentViews.tsx', 'HK-V2ACT-CONSENT-01: Read buttons route through the gate’s opener; the view stays stateless and locked strings are unchanged'],
      ['src/platform/externalIntelligenceClient.ts', 'HK-V2ACT-CAL-03: redeem the single-use Calendar completion handle as the signed-in account'],
      ['supabase/tests/migration-chain.mjs', 'HK-V2ACT-CAL-03: register the additive calendar OAuth completion migration'],
      ['tests/migrationChain.test.mjs', 'HK-V2ACT-CAL-03: the governed post-certification chain names the new migration'],
      ['.gitattributes', 'HK-V2ACT-CAL-03: pin the new migration LF'],
      ['tests/claude.v2act.calendarOAuthBinding.test.mjs', 'HK-V2ACT-CAL-03: run the shipping and previous OAuth handlers against a PKCE-enforcing simulated Google through CSRF, replay, expiry, switching and race attacks'],
      ['supabase/functions/_emergency/calendar-oauth-paused/index.ts', 'HK-V2ACT-CAL-03 emergency Production mitigation: pause new Calendar connections under the calendar-oauth slug; no storage, secret or network dependency'],
      ['tests/localNotificationArchitecture.test.mjs', 'Register the reviewed emergency function folder as carrying no notification delivery path'],
      ['tests/claude.v2act.calendarMitigation.test.mjs', 'Execute the exact mitigation and the pinned pre-repair Calendar functions: attack before/after, existing sync and disconnect preserved, shipped builds degrade quietly'],
      ['tests/accountDeletion/providerGuardServiceRole.test.mjs', 'HK-V2ACT-GUARD-01: prove under the real service_role that active accounts can write provider tables and pending-deletion accounts are still refused, with no new grant'],
      ['tests/claude.v2act.consentLegalLinks.test.mjs', 'Render the real consent gate through failed, recovered and cross-account late document opens'],
      ['.github/workflows/v2-integration-validation.yml', 'Run the unchanged mandatory gate on this lane’s exact pushed SHA'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register this lane and its changed files'],
      ['docs/handoffs/V2_CLAUDE_ACTIVATION_20261113.md', 'Activation matrix, journeys, parity, defect ledger, promotion packet and RevenueCat handoff with evidence limits stated'],
    ],
  },
  {
    id: 'HK-V2-RELEASE-PREFLIGHT-20261113 (authorize the V2 candidate branch in the release guard; AND-SH-01)',
    // Release-control only: one exact branch name added to RELEASE_BRANCHES. Every identity, backend, consent, clean-tree, upstream and
    // live-remote-SHA check is unchanged. No app, backend, migration, permission or signing change.
    branch: null,
    owned: [],
    migrations: [],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['scripts/verify-release-identity.mjs', 'AND-SH-01: add the exact V2 candidate branch to RELEASE_BRANCHES; provenance checks unchanged'],
      ['tests/releaseIdentity.test.mjs', 'AND-SH-01: pin the three-branch allowlist; V2 lane branches and look-alike names stay refused'],
      ['tests/releaseProvenanceRemote.test.mjs', 'AND-SH-01: pin the three-branch allowlist and accept the exact V2 branch'],
      ['docs/release/ANDROID_RELEASE_IDENTITY.md', 'AND-SH-01: document the V2 release source and its Android/iOS Production preflight commands'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register this release-control lane'],
    ],
  },
  {
    id: 'HK-V2-AUTONOMOUS-UPGRADE-20261112 (V2 source candidate: Today/Daily Load, Talk It Out, Premium, Onboarding, Native UX)',
    // Exact-file ownership of the five V2 upgrade workstreams plus the integration's own repairs. No migration, schema, root collection,
    // sync kind, backend contract or permission change: every unrelated path stays default-deny.
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['.github/workflows/v2-integration-validation.yml',
        'V2UP integration: run the same validation-only repository gate on the V2 source candidate branch; no build, deploy or secrets'],
      ['app/(app)/life/inbox.tsx',
        'V2UP-B: Life Inbox route wires the review/bulk-approval view'],
      ['app/onboarding/plus.tsx',
        'V2UP-D: onboarding screens use the shared scaffold back-navigation and first-step flow'],
      ['app/onboarding/profile.tsx',
        'V2UP-D: onboarding screens use the shared scaffold back-navigation and first-step flow'],
      ['app/onboarding/strengths.tsx',
        'V2UP-D: onboarding screens use the shared scaffold back-navigation and first-step flow'],
      ['app/onboarding/struggles.tsx',
        'V2UP-D: onboarding screens use the shared scaffold back-navigation and first-step flow'],
      ['app/onboarding/talk-it-out.tsx',
        'V2UP-D: onboarding screens use the shared scaffold back-navigation and first-step flow'],
      ['app/sign-in.tsx',
        'V2UP-E: sign-in accessibility (labels, announcements)'],
      ['docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md',
        'V2UP-E: parity addendum for PC-V2UP-E01'],
      ['docs/audits/HK_PLATFORM_PARITY_REGISTRY.json',
        'V2UP-E: registers the one new Platform.OS expression (iOS-only announcement helper, PC-V2UP-E01)'],
      ['src/data/seed/talkItOutScript.ts',
        'V2UP-B: Talk It Out scripted uncertainty copy'],
      ['src/design/announce.ts',
        'V2UP-E: design-system accessibility (announce helper, Sheet, TextField)'],
      ['src/design/components/Sheet.tsx',
        'V2UP-E: design-system accessibility (announce helper, Sheet, TextField)'],
      ['src/design/components/TextField.tsx',
        'V2UP-E: design-system accessibility (announce helper, Sheet, TextField)'],
      ['src/domain/dailyLoadIssues.ts',
        'V2UP-A: capacity issue lists every droppable/shortenable candidate (largestTask* is candidates[0]); pure derivation'],
      ['src/domain/recommendationActions.ts',
        'V2UP-A: capacity approvals accept any live candidate and re-derive from live state; one decision per day unchanged'],
      ['src/features/account/AccountPanel.tsx',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/account/AccountStatusSection.tsx',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/account/AccountStatusView.tsx',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/account/DeleteAccountPanel.tsx',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/account/DeletionGate.tsx',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/account/RestorePurchasesControl.tsx',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/account/accountStatusModel.ts',
        'V2UP-E: Account/Settings status summary and accessibility'],
      ['src/features/consent/consentSummary.ts',
        'V2UP-E: read-only AI consent summary; consent semantics and copy unchanged'],
      ['src/features/consent/useAiConsentSummary.ts',
        'V2UP-E: read-only AI consent summary; consent semantics and copy unchanged'],
      ['src/features/daily-load/DailyLoadCard.tsx',
        'V2UP-A: Daily Load capacity options and One Move card'],
      ['src/features/daily-load/capacityOptionCopy.ts',
        'V2UP-A: Daily Load capacity options and One Move card'],
      ['src/features/momentum/premium/PremiumMomentumSection.tsx',
        'V2UP-C: Premium surfaces reflect server-derived state'],
      ['src/features/onboarding/FirstStepCard.tsx',
        'V2UP-D: onboarding first-step selector and back navigation'],
      ['src/features/onboarding/OnboardingScaffold.tsx',
        'V2UP-D: onboarding first-step selector and back navigation'],
      ['src/features/onboarding/backNavigation.ts',
        'V2UP-D: onboarding first-step selector and back navigation'],
      ['src/features/onboarding/firstStep.ts',
        'V2UP-D: onboarding first-step selector and back navigation'],
      ['src/features/one-move/OneMoveCard.tsx',
        'V2UP-A: Daily Load capacity options and One Move card'],
      ['src/features/premium/usePremiumHome.ts',
        'V2UP-C: Premium surfaces reflect server-derived state'],
      ['src/features/talk-it-out/TalkItOutView.tsx',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/CaptureCards.tsx',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/LifeInboxView.tsx',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/bulk.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/coordinator.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/copy.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/owner.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/recordRoute.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/capture/viewModel.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/talk-it-out/engine.ts',
        'V2UP-B: Talk It Out / Smart Inbox capture, review and bulk approval'],
      ['src/features/today/TodayBriefing.tsx',
        'V2UP-A+D integration: Today renders A recommendations and D first-step card together; no automatic commit'],
      ['src/monetization/PremiumStateProvider.tsx',
        'V2UP-C: refresh entitlement after a subscription denial so stale Premium state cannot linger; server stays authoritative'],
      ['src/monetization/premiumHomeCopy.ts',
        'V2UP-C: Premium home copy for free users; no pricing or trial copy change'],
      ['src/platform/deviceLocation.ts',
        'V2UP-E: read-only location permission state for the Settings summary; requests nothing, stores nothing'],
      ['src/platform/systemLinks.ts',
        'V2UP-SEC-01: refuse incoming links with invalid percent-encoding or over 2048 chars before Expo Router parses them (decode-uri-component DoS advisory GHSA-vcc3-ghjq-m6fr); no state'],
      ['src/store/OneMoveContext.tsx',
        'V2UP-A: One Move completion commits through the store before confirming'],
      ['src/store/ScheduleContext.tsx',
        'V2UP-A: Daily Load actions commit through the store before confirming (save-before-say)'],
      ['src/store/TalkItOutContext.tsx',
        'V2UP-B: Talk It Out capture binds to the owning account/household and fails closed on a change'],
      ['tests/design-system/fixtures/light-baseline.json',
        'V2UP-E: baseline records the TextField default polite live region; presentation only'],
      ['tests/support/v2upCaptureBoundary.mjs',
        'V2UP-B: test double for the capture boundary; test-only'],
      ['tests/v2up.b.captureTurn.test.mjs',
        'V2UP-B: Smart Inbox review, uncertainty and capture-turn tests (incl. the account-switch fence)'],
      ['tests/v2up.b.review.test.mjs',
        'V2UP-B: Smart Inbox review, uncertainty and capture-turn tests (incl. the account-switch fence)'],
      ['tests/v2up.b.reviewUi.test.mjs',
        'V2UP-B: Smart Inbox review, uncertainty and capture-turn tests (incl. the account-switch fence)'],
      ['tests/v2up.b.uncertainty.test.mjs',
        'V2UP-B: Smart Inbox review, uncertainty and capture-turn tests (incl. the account-switch fence)'],
      ['tests/v2up.integration.today.test.mjs',
        'V2UP A+D integration: the real Today body renders the first-step selector and the capacity recommendation together; accept/another/decline, no automatic commit, state survives remount'],
      ['tests/support/v2upTodaySeamStubs.mjs',
        'V2UP A+D integration: test-only stand-ins for the peripheral panels and two contexts around the Today seam'],
      ['tests/platformParity/persistentRestore.test.mjs',
        'V2UP-DEF-E02: the Restore Purchases route test stubs the new account status section it is not about; no assertion weakened'],
      ['tests/platformParity/support/restoreRoute.mjs',
        'V2UP-DEF-E02: test-only stub for the account status section'],
      ['docs/handoffs/V2_SONNET_TO_CODEX_20261112.md',
        'V2UP integration: source-candidate handoff (ledger, defects, verification matrix, dependency triage, blockers); no executable behavior'],
      ['tests/v2up.deepLinkHardening.test.mjs',
        'V2UP-SEC-01 regression: hostile deep links refused cheaply, ordinary links and OAuth returns unchanged'],
      ['tests/v2up.e.accountStatus.test.mjs',
        'V2UP-E: native UX, accessibility, consent and account-status tests'],
      ['tests/v2up.e.announce.test.mjs',
        'V2UP-E: native UX, accessibility, consent and account-status tests'],
      ['tests/v2up.e.consentSummary.test.mjs',
        'V2UP-E: native UX, accessibility, consent and account-status tests'],
      ['tests/v2up.e.nativeA11y.test.mjs',
        'V2UP-E: native UX, accessibility, consent and account-status tests'],
      ['tests/v2up.onboarding.test.mjs',
        'V2UP-D: onboarding first-step and back-navigation tests'],
      ['tests/v2up.premiumHomeFreeCopy.test.mjs',
        'V2UP-C: Premium stale-state and free-copy tests'],
      ['tests/v2up.premiumStaleState.test.mjs',
        'V2UP-C: Premium stale-state and free-copy tests'],
      ['tests/v2up.today.test.mjs',
        'V2UP-A/D: Today, Daily Load, One Move and first-step interaction tests'],
    ],
  },
  {
    id: 'HK-V2-ANDROID-E2E-20261021 (Build 2 Android emulator E2E defect repair)',
    // Repairs found by running the release APK on an Android emulator against Staging. Exact-file ownership only: no Meals
    // functionality, migration, schema, root collection or sync kind; every unrelated path stays default-deny.
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/platform/webCryptoShim.ts',
        'AE2E-D02: fill-only WebCrypto (getRandomValues, SHA digest) backed by expo-crypto so supabase-js PKCE uses S256 with a CSPRNG verifier; no state, no persistence'],
      ['src/platform/installWebCrypto.ts',
        'AE2E-D02: side-effect module the root layout imports first to install the shim before any Supabase client exists'],
      ['tests/webCryptoShim.test.mjs', 'AE2E-D02 regression: RFC 7636 S256 vector, supabase-js returns s256, fill-only, unknown algorithms refused'],
      ['tests/deletionGateCovering.test.mjs', 'AE2E-D01 regression: a deletion re-check covers the mounted app instead of unmounting it'],
      ['tests/support/deletionGateBoundary.mjs', 'AE2E-D01 test double for DeletionGate runtime imports; test-only'],
      ['docs/testing/build2-android-e2e/REPORT.md', 'Android emulator E2E evidence report and defect register; no executable behavior'],
      ['docs/testing/build2-android-e2e/REVENUECAT_FOLLOW_UP.md', 'Owner-deferred RevenueCat and free-trial work register; no executable behavior'],
      ...['A01-welcome', 'A02-premium-offer', 'C02-consent-ready', 'C06-profile', 'D03-today-with-task', 'E04-quarantine-conflict',
        'F02-B-account-premium', 'F05-momentum', 'F07-daily-load-review', 'F08-daily-load-considered', 'F10-momentum-with-data',
        'H02-ai-response', 'H05-after-reject', 'H07-report-submitted', 'I01-offline-relaunch'].map((name) =>
        [`docs/testing/build2-android-e2e/screens/${name}.png`, 'Android emulator screenshot evidence (disposable Staging test accounts, no personal data)']),
    ],
  },
  {
    id: 'HK-PREMIUM-STORE-CERT-20261021 (authorized Premium integration and D06 repair)',
    branch: null,
    // Exact D06 adapter path: native transport classification only; no new domain model or cloud authority.
    owned: [/^src\/domain\/account\/accountAccessStatus\.ts$/, /^src\/monetization\/sdkKeyPolicy\.ts$/, /^docs\/audits\/premium-store-integration-20261021\//, /^scripts-dev\/premium-store-certification\//,
      /^supabase\/migrations\/20261021075347_premium_verified_subscription_period\.sql$/, /^supabase\/migrations\/20261021083447_premium_test_store_checkout_isolation\.sql$/],
    migrations: ['supabase/migrations/20261021075347_premium_verified_subscription_period.sql','supabase/migrations/20261021083447_premium_test_store_checkout_isolation.sql'],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/domain/sync/syncRuntime.ts', 'D06: persistent cloud-suspension latch prevents account refresh from restarting sync during local-only offline access; no sync schema or kind change'],
      ['src/monetization/config.ts', 'Premium store certification: reject swapped, placeholder, secret and Production Test Store keys before SDK configuration'],
    ],
  },
  {
    id: 'HK-V2-IOS-AUDIT-20261019 (Build 2 Photos permission and Apple readiness review)',
    // PR #37 was reviewed and merged into the 2026-10-20 mobile candidate. These two
    // documents are audit evidence, not Meals-owned functionality or new schema.
    // Explicit exact-file ownership preserves the boundary scan's default-deny
    // rule for every unrelated document, path, migration, or feature change.
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['docs/audits/HK_V2_IOS_FULL_READINESS_AUDIT_20261019.md',
        'Reviewed iOS PR #37: dated Apple Build 2 source/config audit, signed-device and App Store gaps classified separately from internal testing; no executable behavior'],
      ['docs/audits/HK_V2_IOS_SHARED_OWNER_HANDOFF_20261019.md',
        'Reviewed iOS PR #37: shared-owner coordination, Photos purpose contract and release evidence boundaries; no entitlement, Meals-domain, or backend mutation'],
    ],
  },
  {
    id: 'HK-FEATURE-09 (Money OS)',
    branch: 'feature/09-money-os',
    owned: [
      /^src\/features\/money\//, /^tests\/money\//, /^docs\/builds\/HK_FEATURE_09_/, /^scripts-dev\/money-/,
      /^supabase\/migrations\/20260922180000_f09_task_payment_mechanism\.sql$/,
    ],
    migrations: ['supabase/migrations/20260922180000_f09_task_payment_mechanism.sql'],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/domain/foundation/commitment.ts', 'HK-FEATURE-09: a task gains the paymentMechanism facet (manual | autopay; null = never stated)'],
      ['src/domain/tasks.ts', 'HK-FEATURE-09: the canonical addTask carries paymentMechanism'],
      ['src/domain/reasoning/attention.ts', 'HK-FEATURE-09: an autopay obligation gets no routine pre-due nudge (never suppresses the overdue case)'],
      ['src/domain/sync/apply.ts', 'HK-FEATURE-09: payment_mechanism is read back by hand, like duration_source'],
      ['src/domain/sync/projection.ts', 'HK-FEATURE-09: payment_mechanism is sent by hand, like duration_source'],
      ['src/domain/sync/syncTypes.ts', 'HK-FEATURE-09: payment_mechanism is an updatable task column'],
      ['tests/build3Audit.capture.test.mjs', 'HK-FEATURE-09: the Money row of the reachability audit REWRITTEN for Money Home (same invariant: every open money task reachable)'],
      ['tests/support/legacyShapes.mjs', 'HK-FEATURE-09: historical task fixtures carry no paymentMechanism'],
      ['.gitattributes', 'HK-FEATURE-09: the LF pin of its migration'],
    ],
  },
  {
    id: 'HK-FEATURE-10 (Work / Career OS)',
    branch: 'feature/10-work-career-os',
    owned: [
      /^src\/features\/work\//, /^tests\/work\//, /^docs\/builds\/HK_FEATURE_10_/, /^scripts-dev\/f10-/, /^app\/opportunity-editor\.tsx$/,
      /^src\/domain\/opportunities\.ts$/, /^src\/domain\/foundation\/opportunity\.ts$/, /^src\/domain\/reasoning\/workCareer\.ts$/,
      // F10's branch wrote its table into the shipping migration; the integration moved it into this additive migration (HK13-D01).
      /^supabase\/migrations\/20260922181000_f10_career_opportunities\.sql$/,
    ],
    migrations: ['supabase/migrations/20260922181000_f10_career_opportunities.sql'],
    schemas: ['CareerOpportunitySchema', 'DependencyRefSchema'],
    rootCollections: ['careerOpportunities'],
    syncKinds: ['opportunity'],
    shared: [
      ['app/_layout.tsx', 'HK-FEATURE-10: the opportunity editor is a guarded modal route, like the task and event editors'],
      ['src/domain/routeAccess.ts', 'HK-FEATURE-10: route access for opportunity-editor'],
      ['src/domain/foundation/structure.ts', 'HK-FEATURE-10: a Dependency endpoint may be an opportunity (DependencyRefSchema)'],
      ['src/domain/foundation/typedRef.ts', 'HK-FEATURE-10: the opportunity typed-reference kind'],
      ['src/domain/structure.ts', 'HK-FEATURE-10: dependency commands accept an opportunity endpoint'],
      ['src/domain/state.ts', 'HK-FEATURE-10: the careerOpportunities root and its integrity checks'],
      ['src/state/initialState.ts', 'HK-FEATURE-10: careerOpportunities starts empty'],
      ['src/data/seed/demoHousehold.ts', 'HK-FEATURE-10: the fictional demo household carries opportunities'],
      ['src/persistence/migrateV3ToV4.ts', 'HK-FEATURE-10: a v3 save migrates with careerOpportunities empty'],
      ['src/domain/reasoning/attention.ts', 'HK-FEATURE-10: opportunity_follow_up attention, from a date she recorded'],
      ['src/domain/sync/foundationSpecs.ts', 'HK-FEATURE-10: the opportunity kind in the foundation manifest'],
      ['supabase/tools/gen-foundation-sql.mjs', 'HK-FEATURE-10: the generator emits the opportunity kind and the dependency endpoint columns'],
      ['src/domain/sync/apply.ts', 'HK-FEATURE-10: the foundation-kind count in a comment'],
      ['src/domain/sync/projection.ts', 'HK-FEATURE-10: the foundation-kind count in a comment'],
      ['src/domain/sync/syncTypes.ts', 'HK-FEATURE-10: the foundation-kind count in a comment'],
      ['src/domain/sync/foundationProjection.ts', 'HK-FEATURE-10: the foundation-kind count in a comment'],
      ['src/features/systems/model/detail.ts', 'HK-FEATURE-10: a routine\'s detail names an opportunity endpoint of a dependency'],
      ['src/features/systems/model/types.ts', 'HK-FEATURE-10: the same, typed'],
      ['src/features/today/model/attentionView.ts', 'HK-FEATURE-10: Today words opportunity_follow_up attention'],
      ['src/features/today/model/refs.ts', 'HK-FEATURE-10: Today opens the opportunity editor from that item'],
      ['src/features/today/model/types.ts', 'HK-FEATURE-10: the opportunity-editor Today route'],
      ['supabase/tests/57-foundation-rls.sql', 'HK-FEATURE-10: RLS checks for opportunity-ended dependencies'],
      ['supabase/tests/58-foundation-integrity.sql', 'HK-FEATURE-10: integrity checks for opportunity-ended dependencies'],
      ['supabase/tests/00-interlock.sql', 'HK-FEATURE-10: the application table count gains career_opportunities'],
      ['supabase/tests/run.mjs', 'HK-FEATURE-10: the harness carries the opportunity table'],
      ['tests/monetization.test.mjs', 'HK-FEATURE-10: the opportunity editor is one more never-paywalled root screen'],
      ['tests/foundationSpecs.test.mjs', 'HK-FEATURE-10: manifest counts gain the opportunity kind'],
      ['tests/hk-ir01/changeBridge.test.mjs', 'HK-FEATURE-10: the sync-kind inventory gains opportunity'],
      ['tests/support/legacyShapes.mjs', 'HK-FEATURE-10: historical fixtures carry no careerOpportunities'],
      ['tests/support/richHousehold.mjs', 'HK-FEATURE-10: one opportunity row'],
    ],
  },
  {
    id: 'HK-FEATURE-11 (Me / Rebuild OS)',
    branch: 'feature/11-me-rebuild-os',
    owned: [
      /^src\/features\/rebuild\//, /^src\/domain\/rebuild\//, /^tests\/rebuild\//, /^docs\/builds\/HK_FEATURE_11_/, /^scripts-dev\/rebuild-/,
      /^app\/\(app\)\/life\/rebuild\.tsx$/, /^supabase\/tests\/78-f11-/, /^supabase\/tests\/journey-rebuild\.mjs$/, /^supabase\/tools\/f11-fingerprint\.mjs$/,
      /^supabase\/tools\/baselines\/(f11|wave3-base)-local-fingerprint\.json$/,
      // Renamed from 20260922180000 by the integration: F09, F11 and F12 all claimed that version (HK13-D02).
      /^supabase\/migrations\/20260922182000_f11_rebuild_focus\.sql$/,
    ],
    migrations: ['supabase/migrations/20260922182000_f11_rebuild_focus.sql'],
    schemas: ['RebuildFocusSchema', 'RebuildFocusLinkSchema', 'FocusTargetSchema'],
    rootCollections: ['rebuildFocuses', 'rebuildFocusLinks'],
    syncKinds: ['rebuildFocus', 'rebuildFocusLink'],
    shared: [
      ['app/(app)/life/index.tsx', 'HK-FEATURE-11: the Me / Rebuild row on the Life hub'],
      ['src/domain/state.ts', 'HK-FEATURE-11: the rebuildFocuses and rebuildFocusLinks roots and their integrity checks'],
      ['src/state/initialState.ts', 'HK-FEATURE-11: both roots start empty'],
      ['src/data/seed/demoHousehold.ts', 'HK-FEATURE-11: the demo household\'s roots'],
      ['src/domain/sync/foundationSpecs.ts', 'HK-FEATURE-11: the rebuildFocus and rebuildFocusLink kinds in the manifest'],
      ['supabase/tools/gen-foundation-sql.mjs', 'HK-FEATURE-11: the generator emits the Rebuild kinds into their own migration'],
      ['src/domain/sync/clash.ts', 'HK-FEATURE-11: two devices connecting the same item to the same Focus made one connection'],
      ['src/platform/supabaseSyncTransport.ts', 'HK-FEATURE-11: a refused row\'s values never reach sync evidence; the live-link unique index is a domain invariant'],
      ['supabase/tests/private-stack.mjs', 'HK-FEATURE-11: the private stack applies the Rebuild migration'],
      ['supabase/tests/run.mjs', 'HK-FEATURE-11: the harness applies the Rebuild migration and runs its suite and journey'],
      ['supabase/tests/00-interlock.sql', 'HK-FEATURE-11: the application table count gains the two Rebuild tables'],
      ['tests/foundationSpecs.test.mjs', 'HK-FEATURE-11: manifest counts gain the two Rebuild kinds'],
      ['tests/hk-ir01/changeBridge.test.mjs', 'HK-FEATURE-11: the sync-kind inventory gains the two Rebuild kinds'],
      ['tests/support/legacyShapes.mjs', 'HK-FEATURE-11: historical fixtures carry no Rebuild roots'],
      ['tests/support/richHousehold.mjs', 'HK-FEATURE-11: one Focus and one Focus link'],
      ['.gitattributes', 'HK-FEATURE-11: the LF pin of its migration'],
    ],
  },
  {
    id: 'HK-FEATURE-12 (Life Admin / Documents)',
    branch: 'feature/12-life-admin-documents',
    owned: [
      /^src\/features\/lifeAdmin\//, /^tests\/lifeAdmin\//, /^docs\/builds\/HK_FEATURE_12_/, /^scripts-dev\/life-admin-/, /^app\/\(app\)\/life\/admin\.tsx$/,
      /^src\/domain\/lifeRecords\.ts$/, /^src\/data\/seed\/demoLifeRecords\.ts$/, /^supabase\/tests\/7[89]-f12-/, /^supabase\/tests\/journey-life-admin\.mjs$/,
      /^supabase\/tests\/run-f12\.mjs$/, /^supabase\/tools\/f12-fingerprint\.mjs$/, /^supabase\/tools\/baselines\/f12-local-fingerprint\.json$/,
      // Renamed from 20260922180000 by the integration (HK13-D02).
      /^supabase\/migrations\/20260922183000_f12_life_records\.sql$/,
    ],
    migrations: ['supabase/migrations/20260922183000_f12_life_records.sql'],
    schemas: ['LifeRecordSchema', 'LifeRecordTaskLinkSchema'],
    rootCollections: ['lifeRecords', 'lifeRecordLinks'],
    syncKinds: ['lifeRecord', 'lifeRecordLink'],
    shared: [
      ['app/(app)/life/index.tsx', 'HK-FEATURE-12: the Life Admin row on the Life hub (a count only)'],
      ['src/domain/state.ts', 'HK-FEATURE-12: the lifeRecords and lifeRecordLinks roots and their integrity checks'],
      ['src/state/initialState.ts', 'HK-FEATURE-12: both roots start empty'],
      ['src/data/seed/demoHousehold.ts', 'HK-FEATURE-12: the demo household\'s records'],
      ['src/domain/account/claim.ts', 'HK-FEATURE-12: a household holding only records is content, not empty'],
      ['src/domain/sync/syncTypes.ts', 'HK-FEATURE-12: lifeRecord and lifeRecordLink registered by hand as core sync kinds'],
      ['src/domain/sync/syncKinds.ts', 'HK-FEATURE-12: the two kinds\' collections'],
      ['src/domain/sync/claimSeam.ts', 'HK-FEATURE-12: the claim seam finds the two kinds\' rows'],
      ['src/domain/sync/apply.ts', 'HK-FEATURE-12: the two kinds are applied'],
      ['src/domain/sync/projection.ts', 'HK-FEATURE-12: the two kinds are projected'],
      ['src/platform/supabaseSyncTransport.ts', 'HK-FEATURE-12: a refused row\'s values never reach sync evidence'],
      ['supabase/tests/private-stack.mjs', 'HK-FEATURE-12: the private stack applies the Life Admin migration'],
      ['supabase/tests/run.mjs', 'HK-FEATURE-12: the harness applies the Life Admin migration and runs its suites and journey'],
      ['supabase/tests/00-interlock.sql', 'HK-FEATURE-12: the application table count gains the two Life Admin tables'],
      ['supabase/tools/README.md', 'HK-FEATURE-12: the prefixed harness and the F12 fingerprint tool'],
      ['tests/hk-ir01/changeBridge.test.mjs', 'HK-FEATURE-12: the sync-kind inventory gains the two Life Admin kinds'],
      ['tests/support/legacyShapes.mjs', 'HK-FEATURE-12: historical fixtures carry no Life Admin roots'],
      ['.gitattributes', 'HK-FEATURE-12: the LF pin of its migration'],
    ],
  },
  {
    id: 'HK-FEATURE-13 (People OS)',
    branch: 'feature/13-people-os',
    owned: [
      /^src\/features\/people\//, /^src\/domain\/people\.ts$/, /^src\/domain\/foundation\/personContext\.ts$/, /^src\/data\/seed\/demoPeople\.ts$/,
      /^app\/\(app\)\/life\/(people|person|person-add|person-follow-up)\.tsx$/, /^tests\/people\//, /^docs\/builds\/HK_FEATURE_13_/,
      /^supabase\/tests\/79-f13-/, /^supabase\/tests\/run-f13\.mjs$/, /^supabase\/migrations\/20260922200000_f13_people_os\.sql$/, /^scripts-dev\/f13-/,
      /^supabase\/tests\/journey-people\.mjs$/, /^supabase\/tools\/baselines\/f13-local-fingerprint\.json$/,
    ],
    migrations: ['supabase/migrations/20260922200000_f13_people_os.sql'],
    schemas: ['PersonContextSchema', 'PersonTaskLinkSchema'],
    rootCollections: ['personContexts', 'personTaskLinks'],
    syncKinds: ['personContext', 'personTaskLink'],
    // (Corrected by the integration: F13 also claimed supabase/tests/sync-integration.mjs and journey-composition.mjs, which its
    // branch never changed — check H — and relied on Meals-line reasons for the five files it did change that are listed last.)
    shared: [
      ['src/domain/sync/foundationSpecs.ts', 'HK-FEATURE-13: two People kinds in the one foundation manifest, generated into their own additive migration'],
      ['supabase/tools/gen-foundation-sql.mjs', 'HK-FEATURE-13: the generator emits an additive migration\'s kinds there, never into the shipping migration'],
      ['src/state/initialState.ts', 'HK-FEATURE-13: the two People collections start empty'],
      ['tests/foundationSpecs.test.mjs', 'HK-FEATURE-13: manifest counts 18 -> 20, each kind checked in its own migration'],
      ['tests/hk-ir01/changeBridge.test.mjs', 'HK-FEATURE-13: the sync kind inventory gains the two People kinds'],
      ['supabase/tests/run.mjs', 'HK-FEATURE-13: the harness applies the additive People migration'],
      ['supabase/tests/00-interlock.sql', 'HK-FEATURE-13: the application table count is 36 once the two People tables exist'],
      ['supabase/tests/private-stack.mjs', 'HK-FEATURE-13: the private stack applies the People migration'],
      ['scripts-dev/meals-boundary-scan.cjs', 'HK-FEATURE-13: registered its own lane in this register'],
      ['src/domain/state.ts', 'HK-FEATURE-13: the personContexts and personTaskLinks roots and their integrity checks'],
      ['src/data/seed/demoHousehold.ts', 'HK-FEATURE-13: the demo household\'s people context'],
      ['tests/support/legacyShapes.mjs', 'HK-FEATURE-13: historical fixtures carry no People roots'],
      ['tests/support/richHousehold.mjs', 'HK-FEATURE-13: one person context and one follow-up link'],
      ['.gitattributes', 'HK-FEATURE-13: the LF pin of its migration'],
    ],
  },
  {
    id: 'HK-F01-F13 integration (INT13 / AUD13)',
    branch: null,
    owned: [
      /^docs\/audits\/HK_F01_F13_/, /^tests\/hk-f01f13\//, /^tests\/migrationChain\.test\.mjs$/, /^supabase\/tests\/migration-chain\.mjs$/,
      /^src\/features\/life\/lifeHubCopy\.ts$/, /^supabase\/tools\/int13-/, /^supabase\/tools\/baselines\/int13-/, /^supabase\/tests\/\d+-int13-/, /^scripts-dev\/int13-/,
      /^supabase\/migrations\/20260922210000_int13_per_owner_uniqueness\.sql$/,
      // AUD13-03: the rule that keeps an earlier day's unsent One Move on the device (HK13-D28), and ENV F's population (HK13-D27).
      /^src\/domain\/sync\/keptLocal\.ts$/, /^supabase\/tests\/helpers\/2\d-wave3-/,
      // AUD13-07: a co-parenting handoff is recognised in one read-only place and handed to Co-Parent by Life (HK13-D35).
      /^src\/domain\/handoffs\.ts$/, /^src\/features\/life\/HandoffKeptHere\.tsx$/,
    ],
    // HK13-D24: the integration's own repair re-issues four existing uniqueness rules per owner; it creates no table, column or kind.
    migrations: ['supabase/migrations/20260922210000_int13_per_owner_uniqueness.sql'],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['supabase/tests/run.mjs', 'INT13-01: one migration chain for every mode, the migration gate, fresh install and the populated upgrade through F13 (HK13-D01..D04); AUD13-03: ENV D applies F08 in chain order (HK13-D27) and ENV F upgrades a populated WAVE3_BASE-era database; AUD13-12: the Co-Parent journey runs with every other journey on the whole chain (HK13-D43)'],
      ['supabase/tests/journey-coparent.mjs', 'AUD13-12: the Co-Parent journey reads the stack database it is given (the private stack under run.mjs), as the Kids journey does (HK13-D43)'],
      ['src/domain/sync/pushEngine.ts', 'AUD13-03: an earlier day\'s One Move the cloud never saw, and the facts about it, stay on the device — sent, it would land as today\'s (HK13-D28)'],
      ['src/domain/sync/changeBridge.ts', 'AUD13-03: the queue top-up does not owe the cloud an earlier day\'s unsent One Move or a fact about one (HK13-D28)'],
      ['scripts-dev/ir01-mutation-check.cjs', 'AUD13-06: two IR01 mutants re-anchored after the integration moved the lines they guard (HK13-D30)'],
      ['scripts-dev/f05-mutation-check.cjs', 'AUD13-09: two F05 SQL mutants target the LIVE sync_push (the last declaration), not F05\'s superseded copy (HK13-D39)'],
      ['supabase/tests/private-stack.mjs', 'INT13-01: the private stack builds the whole chain and names both stack databases (HK13-D06)'],
      ['supabase/tools/gen-foundation-sql.mjs', 'INT13-01: one additive-migration mechanism for F10, F11 and F13, and the dependencies widening (HK13-D05)'],
      ['src/domain/sync/foundationSpecs.ts', 'INT13-00/01: the union of four manifests, one migration field, REF_EXTENSIONS (HK13-D05)'],
      ['src/domain/sync/syncTypes.ts', 'INT13-00/01: the union of F09, F10 and F12; the renamed F12 migration in a comment'],
      ['src/domain/sync/apply.ts', 'INT13-00: the union of F09, F10 and F12'],
      ['src/domain/sync/projection.ts', 'INT13-00: the union of F09, F10 and F12'],
      ['src/domain/reasoning/attention.ts', 'INT13-00: the union of F09 (autopay) and F10 (opportunity follow-up)'],
      ['src/platform/supabaseSyncTransport.ts', 'INT13-00: one redaction implementation where F11 and F12 each wrote one (HK13-D07); AUD13-01b: the two person-context unique indexes are domain invariants (HK13-D13)'],
      ['src/domain/sync/clash.ts', 'AUD13-01b: two devices\' contexts for one person are ONE context — adopted, never minted beside it (HK13-D13)'],
      ['src/domain/sync/pullEngine.ts', 'AUD13-01b: an adoption whose words differed is recorded as evidence; adopt never re-points a mapped row (HK13-D13)'],
      ['src/domain/categories.ts', 'AUD13-02a: scopeForNewRow — a new row takes its category\'s visibility (HK13-D14)'],
      ['src/domain/interpretations.ts', 'AUD13-02a: an accepted Talk It Out capture takes its category\'s visibility (HK13-D14)'],
      ['src/features/tasks/TaskForm.tsx', 'AUD13-02a: a new task (and a Needs Me promotion) takes its category\'s visibility (HK13-D14); AUD13-04c: completing a Money item says "Mark paid" / "Mark received" (HK13-D19)'],
      ['src/features/calendar/EventForm.tsx', 'AUD13-02a: a new event takes its category\'s visibility (HK13-D14); AUD13-07: a co-parenting handoff is never edited here, it is handed to Co-Parent (HK13-D35)'],
      ['src/features/calendar/CalendarScreen.tsx', 'AUD13-07: tapping a co-parenting handoff opens it in Co-Parent, not the generic event form (HK13-D35)'],
      ['src/features/today/model/refs.ts', 'AUD13-07: an event opens its editor, a co-parenting handoff opens in Co-Parent (HK13-D35)'],
      ['src/features/today/model/types.ts', 'AUD13-07: Today may open Co-Parent for a handoff (HK13-D35)'],
      ['src/features/today/model/mattersView.ts', 'AUD13-07: a handoff on today\'s list opens in Co-Parent (HK13-D35)'],
      ['src/features/today/model/oneMoveView.ts', 'AUD13-07: a One Move on a handoff opens it in Co-Parent (HK13-D35)'],
      ['src/features/kids/containers.tsx', 'AUD13-07: a co-parenting handoff opens in Co-Parent; the Kids editor never edits one (HK13-D35)'],
      ['src/features/people/ui/PersonDetailView.tsx', 'AUD13-06: a save failure or refusal is not shown in plum (HK13-D31)'],
      ['src/features/people/ui/AddPersonView.tsx', 'AUD13-06: a save failure or refusal is not shown in plum (HK13-D31)'],
      ['src/features/people/ui/FollowUpFormView.tsx', 'AUD13-06: a save failure or refusal is not shown in plum (HK13-D31)'],
      ['src/features/people/containers.tsx', 'AUD13-06: a refusal is not shown in plum (HK13-D31)'],
      ['src/domain/state.ts', 'INT13-00: the union of four roots; AUD13-01: every later root defaults to [] so an older save loads (HK13-D08)'],
      ['src/domain/account/claim.ts', 'AUD13-01: one CONTENT_COLLECTIONS list, so no later root reads as an empty household (HK13-D09)'],
      ['src/state/initialState.ts', 'INT13-00: the union of four roots'],
      ['src/data/seed/demoHousehold.ts', 'INT13-00: the union of four features\' demo rows'],
      ['app/(app)/life/index.tsx', 'INT13-02: the reconciled Life hub: two sections, every area reachable, truthful copy (HK13-D10); AUD13-05a: paused Focuses are named (HK13-D23)'],
      ['src/features/life/lifeStatus.ts', 'INT13-02: the co-parenting category row opens Feature 07\'s screen (HK13-D10); AUD13-05a: the Money row says only what today\'s slice shows (HK13-D23)'],
      ['supabase/tests/00-interlock.sql', 'INT13-00: the application table count is 41 with every feature\'s tables'],
      ['tests/foundationSpecs.test.mjs', 'INT13-00/01: the union of four manifests\' counts; each kind in its own migration'],
      ['tests/hk-ir01/changeBridge.test.mjs', 'INT13-00: the union of the sync-kind inventory'],
      ['tests/support/legacyShapes.mjs', 'INT13-00: the union of the later roots stripped from historical fixtures'],
      ['tests/support/richHousehold.mjs', 'INT13-00: the union of the later rows'],
      ['.gitattributes', 'INT13-01: the LF pins follow the renamed and new additive migrations'],
      ['scripts-dev/meals-boundary-scan.cjs', 'AUD13: registered F09-F12 and the integration, and made the accounting exact (HK13-D11)'],
      ['tests/meals/boundary.test.mjs', 'AUD13: the routing guarantee asks who changed a routing file, not only whether (HK13-D11)'],
      ['src/domain/oneMove.ts', 'AUD13-04b: only a duration she gave makes a task "small" or is quoted back as an estimate (HK13-D12); AUD13-04c: expected income and a pre-due autopay bill are never the One Move (HK13-D19)'],
      ['tests/oneMove.test.mjs', 'AUD13-04b: HK13-D12 coverage; a duration a test treats as hers now says it is hers (`user`)'],
      ['tests/today/components.test.mjs', 'AUD13-04b: HK13-D12 — the card quotes her own (`user`) duration'],
      ['tests/today/scenarios2.test.mjs', 'AUD13-04b: HK13-D12 — "Why this?" quotes her own duration, and nothing for the planning default'],
    ],
  },
  {
    id: 'HK-PROTOTYPE-REFINEMENTS (FR01 / Notifications / External Intelligence)',
    branch: null,
    owned: [
      /^docs\/refinements\//,
      /^app\/\+native-intent\.tsx$/,
      /^scripts-dev\/ocr-assist-mutation-check\.cjs$/,
      /^src\/domain\/account\/sessionClient\.ts$/,
      /^src\/external\//,
      /^src\/features\/calendar\/(GoogleCalendarPanel|useGoogleCalendarBridge)\.tsx?$/,
      /^src\/features\/today\/(TomorrowReminderCard|WeatherContextCard)\.tsx$/,
      /^src\/notifications\//,
      /^src\/platform\/(deviceLocation|externalIntelligenceClient|googleIdentityOAuth|localNotifications|supabaseSessionClient)\.ts$/,
      /^src\/store\/LocalNotificationProvider\.tsx$/,
      /^supabase\/blueprints\//,
      /^supabase\/functions\//,
      /^supabase\/migrations\/(20260924183000_env_function_alignment|20260925141432_external_calendar_connections)\.sql$/,
      /^tests\/weather\//,
      /^tests\/support\/googleAuth\//,
      /^tests\/(backendEnvironment|externalIntelligenceArchitecture|localNotificationArchitecture|localNotificationOwnership|localReminderPlan|sessionContinuityTransport|supabaseSessionClient|googleAuthParity)\.test\.mjs$/,
    ],
    migrations: [
      'supabase/migrations/20260924183000_env_function_alignment.sql',
      // Google Calendar: two service-only tables (RLS on, no client grant), already applied to Staging and Production.
      'supabase/migrations/20260925141432_external_calendar_connections.sql',
    ],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['.env.example', 'Prototype refinements: document backend intent and provider IDs without secrets; Weather device-location refinement: the fixed weather anchor variables are retired (Weather is located by the device, with no build-time location); Google Auth Parity: mark the per-platform Google client id variables obsolete (no longer read)'],
      ['.gitattributes', 'Prototype refinements: pin the governed function-alignment and Google Calendar migrations to LF'],
      ['app.json', 'OCR Assist refinement: register the expo-image-picker plugin (camera only; photos and microphone permissions declined) for on-device document capture; Weather device-location refinement: register expo-location (foreground/approximate only; Always, background, Motion and foreground-service off) and block Android fine location; Calendar activation: register the expo-notifications native plugin for the device-local reminder'],
      ['app/_layout.tsx', 'Notifications refinement: mount the device-local notification controller without changing household truth'],
      ['app/sign-in.tsx', 'FR01: expose the existing sign-in route as a safe reconnect path for auth-degraded accounts; Google Auth Parity: comment no longer claims availability depends on a Google client id'],
      ['eas.json', 'FR01 environment guard: declare production backend intent for candidate profiles without embedding credentials; Calendar activation: pin development builds to the Staging backend'],
      ['package.json', 'Notifications refinement: add the SDK-57 local notifications native dependency; OCR Assist refinement: add the exact expo-ocr-kit 0.1.4 pin and the image picker, manipulator and file-system dependencies; Weather device-location refinement: add expo-location (SDK 57 line) for foreground device location'],
      ['package-lock.json', 'Notifications refinement: lock the SDK-57 local notifications dependency graph; OCR Assist refinement: lock the on-device OCR and image dependencies; Weather device-location refinement: lock expo-location'],
      ['src/config/supabase.ts', 'FR01 environment guard: fail closed when a declared Her Keys environment points at the wrong Supabase project; Google Auth Parity: retire the unused per-platform Google client id config'],
      ['src/platform/googleProvider.ts', 'Google Auth Parity: one Supabase OAuth (PKCE) identity path for iOS and Android, replacing per-platform OIDC client ids'],
      ['src/platform/supabaseCloud.ts', 'Google Auth Parity: run the in-memory Supabase client with the PKCE flow so the OAuth return carries a code, never a token'],
      ['src/domain/account/accountRuntime.ts', 'FR01: install and refresh the transport session before accountBound can start sync'],
      ['src/domain/account/authState.ts', 'FR01: same-actor session recovery rotates credentials without changing household identity'],
      ['src/domain/routeAccess.ts', 'FR01: an auth-degraded bound account may open sign-in to reconnect without losing local access'],
      ['src/domain/tomorrowPreview.ts', 'Notifications refinement: expose overlap count for privacy-safe reminder planning'],
      ['src/features/calendar/CalendarScreen.tsx', 'External Intelligence refinement: compose a dormant read-only Google Calendar projection'],
      ['src/features/today/TodayBriefing.tsx', 'External Intelligence and notifications refinements: compose dormant weather and opt-in reminder surfaces'],
      ['src/platform/supabaseSyncTransport.ts', 'FR01: classify authentication failures as paused transport state rather than domain conflict evidence'],
      ['src/store/AccountProvider.tsx', 'FR01 and external refinement: own refresh lifecycle and let dormant adapters detect absent account context'],
      ['src/store/accountRuntimeInstance.ts', 'FR01 and external refinement: share the authenticated data client with session continuity and provider adapters; Google Auth Parity: register Google only where the secure credential store exists (not web)'],
      ['supabase/.gitignore', 'External Intelligence refinement: keep local Edge Function secrets out of source control'],
      ['supabase/config.toml', 'External Intelligence refinement: declare explicit JWT boundaries for dormant Edge Functions'],
      ['supabase/tests/migration-chain.mjs', 'Environment convergence: register the governed function-alignment migration in the canonical chain; Calendar activation: register the applied Google Calendar service-only migration'],
      ['tests/migrationChain.test.mjs', 'Environment convergence: validate the post-certification function-alignment segment separately from feature migrations; Calendar activation: pin the applied Calendar migration by hash and prove it service-only'],
      ['tests/accountRuntime.test.mjs', 'FR01 regression: expired-session test now exercises an explicit failed refresh rather than pre-FR01 behavior'],
      ['tests/calendarValidation.test.mjs', 'External Intelligence refinement: preserve the historical Feature 03 scan around the new provider adapter boundary'],
      ['tests/hk-f01f13/syncRegistry.test.mjs', 'Environment convergence: registry validation reads the aligned live sync_push body'],
      ['tests/routeAccess.test.mjs', 'FR01: regression coverage for auth-degraded reconnect access; Google Auth Parity: Expo Router + special files (+native-intent) are not routes'],
      ['tests/tomorrowPreview.test.mjs', 'Notifications refinement: regression coverage for overlap count'],
      ['tsconfig.json', 'External Intelligence refinement: keep Expo app typechecking separate from Deno Edge Function source'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Prototype refinement accounting: register post-certification changes so the historical Meals boundary remains exact'],
    ],
  },
  {
    id: 'HK-V1-FINALIZATION-PART-1 (iOS / Android platform parity audit)',
    branch: null,
    owned: [
      /^docs\/audits\/HK_(IOS_ANDROID_PLATFORM_PARITY\.md|PLATFORM_PARITY_(REGISTRY\.json|REMOTE_CHECKS\.md)|PRE_ARTIFACT_SERVICE_CONFIG\.md)$/,
      /^assets\/her-keys-4-house(?:-adaptive-foreground)?\.png$/,
      /^src\/platform\/systemLinks\.ts$/,
      /^src\/features\/account\//,
      /^scripts-dev\/platform-parity-mutation-check\.cjs$/,
      /^tests\/platformParity\//,
    ],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['app/+native-intent.tsx', 'Platform parity audit PP-D01: the Google Calendar OAuth return is also kept from the router, so Android no longer lands on Unmatched Route after connecting'],
      ['tests/googleAuthParity.test.mjs', 'Platform parity audit PP-D02: host-independent source scan paths; PP-D01: the router hook composes the identity guard with the Calendar return'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Platform parity audit: register the audit lane'],
      ['app/sign-in.tsx', 'Platform parity repair PP-D04: the existing route becomes Your Account (sign in / reconnect / connected with Sign out) through AccountPanel; PP-D03: iOS-only cross-platform provider note'],
      ['src/domain/routeAccess.ts', 'Platform parity repair PP-D04: the account modal guard opens for every non-quarantined state; PP-D21: authenticating no longer closes every screen (the stack collapsed onto Expo Router system routes mid sign-in)'],
      ['src/features/today/TodayBriefing.tsx', 'Platform parity repair PP-D04: one quiet account entry beside the existing shell notices'],
      ['tests/routeAccess.test.mjs', 'Platform parity repair PP-D04 / PP-D21: account-guard and authenticating route coverage'],
    ],
  },
  {
    id: 'HK-FE-UI-02 (frontend UI / motion polish pass)',
    branch: null,
    owned: [
      /^assets\/splash-brand\.png$/,
      /^src\/design\/motion\.ts$/,
      /^src\/design\/components\/(animated|HubHeader|TabIcon)\.tsx$/,
      /^tests\/support\/icon-stub\.tsx$/,
      /^docs\/handoffs\/HK_FRONTEND_POLISH_HANDOFF\.md$/,
    ],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['app.json', 'HK-FE-UI-02: expo-splash-screen plugin config for the launch bridge (charcoal + derived gold brand mark); expo-font plugin registered (peer of the icon family)'],
      ['app/_layout.tsx', 'HK-FE-UI-02: the native splash fades into the warm interior (setOptions duration/fade)'],
      ['app/(app)/_layout.tsx', 'HK-FE-UI-02: one tab icon family (Ionicons outline/filled) with a restrained selected-state emphasis; the AI tab label shortens to AI; structure unchanged'],
      ['app/index.tsx', 'HK-FE-UI-02: the Welcome brand bridge (one quiet gold key mark) and a deliberate entrance; copy and flow unchanged'],
      ['package.json', 'HK-FE-UI-02: add expo-splash-screen (splash config), @expo/vector-icons (the single icon family) and expo-font (its required peer), all via expo install on the SDK 57 line'],
      ['package-lock.json', 'HK-FE-UI-02: lock the presentation dependencies'],
      ['src/design/tokens.ts', 'HK-FE-UI-02: brand bridge tokens (charcoal/gold, brand moments only); no existing token changed'],
      ['src/design/components/index.ts', 'HK-FE-UI-02: export the new animated/HubHeader/TabIcon primitives'],
      ['src/design/components/intelligence.tsx', 'HK-FE-UI-02: RecommendationBlock gains an optional raised prop (default unchanged) so the One Move can own its screen'],
      ['src/design/components/SegmentBar.tsx', 'HK-FE-UI-02: opt-in animated fill settle (animated prop, default off); counts and colors unchanged'],
      ['src/design/components/systemStates.tsx', 'HK-FE-UI-02: EmptyState gains the quiet mark and a standard entrance; props unchanged'],
      ['src/features/daily-load/LoadMeter.tsx', 'HK-FE-UI-02: the load meter opts into the animated settle; load math untouched'],
      ['src/features/one-move/OneMoveCard.tsx', 'HK-FE-UI-02: the recommendation is raised; completion settles in with a deliberate entrance and a quiet check; logic unchanged'],
      ['src/features/today/TodayBriefing.tsx', 'HK-FE-UI-02: Today sections enter with a capped stagger; composition order and logic unchanged'],
      ['src/features/work/WorkOverview.tsx', 'HK-FE-UI-02: the shared HubHeader replaces the doubled WORK NOW/TODAY overlines; content unchanged'],
      ['src/features/kids/views/KidsHubView.tsx', 'HK-FE-UI-02: the Kids hub opens with the shared HubHeader (its existing intro becomes the lede)'],
      ['src/features/money/MoneyBody.tsx', 'HK-FE-UI-02: the Money hub opens with the shared HubHeader'],
      ['src/features/meals/MealsBody.tsx', 'HK-FE-UI-02: the Meals hub opens with the shared HubHeader'],
      ['src/features/meals/mealCopy.ts', 'HK-FE-UI-02: the hub lede lives in the audited copy module'],
      ['tests/support/register-jsx.mjs', 'HK-FE-UI-02: redirect @expo/vector-icons to the icon stub in the test floor'],
      ['tests/support/rn-stub.tsx', 'HK-FE-UI-02: the stub gains the Animated/Easing/AccessibilityInfo surface the motion primitives use'],
      ['scripts-dev/meals-boundary-scan.cjs', 'HK-FE-UI-02: register the polish-pass lane'],
      ['credentials.json', 'HK-FE-UI-02: pre-existing device-local credential file; out of scope, never read, staged or committed'],
    ],
  },
  {
    id: 'HK-BUILD-02 (Gemini integration / release identity / certification)',
    branch: null,
    owned: [
      /^\.github\/(CODEOWNERS|workflows\/build2-[a-z-]+\.yml)$/,
      /^docs\/build2\//,
      /^docs\/handoffs\/HK_BUILD2_GEMINI_HANDOFF\.md$/,
      /^docs\/release\/ANDROID_RELEASE_IDENTITY\.md$/,
      /^scripts\/verify-release-identity\.mjs$/,
      /^src\/features\/talk-it-out\/providerContract\.ts$/,
      /^src\/platform\/herKeysAiClient\.ts$/,
      /^supabase\/functions\/herkeys-ai\//,
      /^tests\/(build2BackendProtection|releaseIdentity|talkItOutAi)\.test\.mjs$/,
      /^tests\/fixtures\/talkItOutAi\.behavior\.json$/,
    ],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/domain/discovery.ts', 'Build 2: only the exact scripted topic/question/option structure of a provider turn is durable, so replay never invents the user\'s words (bac6bb6)'],
      ['src/features/talk-it-out/TalkItOutView.tsx', 'Build 2: restrained async states and a retry for a degraded Talk It Out turn'],
      ['src/features/talk-it-out/capture/copy.ts', 'Build 2: the async status and retry copy lives in the Talk It Out copy module'],
      ['src/store/TalkItOutContext.tsx', 'Build 2: Talk It Out talks to the authenticated Her Keys AI function, with the scripted path as the fallback'],
      ['src/store/accountRuntimeInstance.ts', 'Build 2: compose the Her Keys AI client with the authenticated session'],
      ['supabase/config.toml', 'Build 2: the herkeys-ai function verifies the signed-in user (verify_jwt)'],
      ['eas.json', 'Build 2: the preview profile stays on the staging backend'],
      ['package.json', 'Build 2: release-identity guard scripts (verify, preflight, EAS post-install); in-SDK patch alignment (expo 57.0.26, expo-constants 57.0.20, expo-router 57.0.24)'],
      ['package-lock.json', 'Build 2: repair the Expo worklets lockfile entry; lock the SDK 57 patch alignment'],
      ['docs/builds/BUILD4.md', 'Build 2 release identity: the Android application id is com.heykeys.app, intentionally different from iOS'],
      ['docs/builds/BUILD4_PHASE0_CHECKPOINT.md', 'Build 2 release identity: the Android application id is com.heykeys.app'],
      ['docs/builds/HK-FE-UI-01-PERMANENT.txt', 'Build 2 release identity: the Android application id is com.heykeys.app'],
      ['docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md', 'Build 2 release identity: the Android application id is com.heykeys.app'],
      ['tests/localNotificationArchitecture.test.mjs', 'Build 2 certification: the backend boundary is a reviewed function registry with no delivery path, so herkeys-ai is allowed and a push function is not'],
      ['tests/hk-f06/homeContext.test.mjs', 'Build 2 certification: fileURLToPath, so a checkout path with a space is not read URL-encoded'],
      ['tests/hk-f06/homeMutations.test.mjs', 'Build 2 certification: fileURLToPath, so a checkout path with a space is not read URL-encoded'],
      ['tests/hk-f06/homeScenarios.test.mjs', 'Build 2 certification: fileURLToPath, so a checkout path with a space is not read URL-encoded'],
      ['tests/hk-f06/homeUi.test.mjs', 'Build 2 certification: fileURLToPath, so a checkout path with a space is not read URL-encoded'],
      ['tests/hk-f06/homeView.test.mjs', 'Build 2 certification: fileURLToPath, so a checkout path with a space is not read URL-encoded'],
      ['tests/hk-f01f13/designGuard.test.mjs', 'Build 2 certification: fileURLToPath, so a checkout path with a space is not read URL-encoded'],
      ['tests/hk-ir01/syncComposition.test.mjs', 'Build 2 certification: the observer cost budget is asked of the fastest call, not of a wall-clock mean taken under a parallel suite'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Build 2 certification: register the Build 2 lane; a registered device-local file absent from the checkout is not hashed'],
    ],
  },
  // (HK-AI-02, the Talk It Out evaluation foundation, is NOT registered on this line. The welcome frontend commit carried its
  // lane entry in from a shared checkout, but none of that lane's files — tests/ai-evals/, its package.json scripts, its
  // .gitignore line — were ever committed with it, so the entry explained changes this tree does not contain and check H
  // rightly failed a clean checkout on it. The lane registers itself in the same commit as its files, as one change.)
  {
    id: 'HK-WELCOME-TREE (welcome/auth frontend shell)',
    branch: 'feature/welcome-tree-auth-frontend',
    // Stacked: forked from the Build 2 tip of this line, not from the integration checkpoint (see check H).
    base: '0cf041a2a3c77659a91c14dadb0524da63553369',
    owned: [/^src\/features\/welcome\//, /^tests\/welcomeAuthShell\.test\.mjs$/],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['app/gallery.tsx', 'Welcome tree: the internal design gallery exercises every welcome/auth state (dev-only surface; no production route or guard touched)'],
      ['app/onboarding/plus.tsx', 'Welcome tree: future-safe Her Keys+ reassurance copy ("keep using the core experience without Her Keys+"); entitlement behavior unchanged'],
      ['src/design/components/TextField.tsx', 'Welcome tree: additive passthrough props (autoCapitalize/autoCorrect/autoComplete/textContentType/returnKeyType/onSubmitEditing, error live-region) for email and one-time-code entry; every default unchanged'],
      ['docs/audits/HK_PLATFORM_PARITY_REGISTRY.json', 'Welcome tree: register PC-07/PC-08 keyboard-avoidance conditionals (same class-E pattern as PC-06)'],
      ['docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md', 'Welcome tree: reference PC-07/PC-08 in the parity report table'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Welcome tree: register the welcome-tree lane (its check-H change, which skipped every lane branch already in HEAD\u2019s history, was replaced by the welcome auth integration with the narrower stacked-lane rule)'],
    ],
  },
  {
    id: 'HK-WELCOME-AUTH-RUNTIME (welcome tree wired to the account runtime)',
    branch: 'integration/welcome-tree-auth-runtime',
    // Stacked on the welcome frontend commit.
    base: '69af50f9339f9449e6286cd7c18d8cbc59ca43db',
    owned: [
      /^src\/domain\/account\/emailOtp\.ts$/,
      /^src\/platform\/emailOtpProvider\.ts$/,
      /^src\/features\/account\/(WelcomeAuthFlow\.tsx|welcomeFlowModel\.ts)$/,
      /^tests\/(emailOtp|emailOtpProvider|welcomeAuthFlow)\.test\.mjs$/,
      /^tests\/support\/welcomeFlow\//,
      /^docs\/integration\/WELCOME_AUTH_/,
    ],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['app/index.tsx', 'Welcome auth: the entry route renders the wired welcome tree for anyone without an account-held household and hands a held, unfinished household on to its audit step; the old Begin \u2192 onboarding/goals path for a signed-out user is gone'],
      ['app/_layout.tsx', 'Welcome auth: no navigator until the stored session is resolved (the shell\u2019s settling presentation shows instead); the access input carries accountSettled'],
      ['app/sign-in.tsx', 'Welcome auth: Your Account reconnects a degraded account through the welcome tree\u2019s reconnect presentation, so an email account can come back; it no longer opens for a signed-out device'],
      ['src/domain/routeAccess.ts', 'Welcome auth: identity is part of the first-run gate \u2014 the audit and the app open only for a household held under an account, the entry is the welcome tree otherwise, and nothing opens before the account restore settles'],
      ['src/domain/account/accountRuntime.ts', 'Welcome auth: passwordless email (request / verify) through one shared session-adoption path with Apple and Google; a numbered-attempt guard drops an authentication answer that outlived its attempt'],
      ['src/domain/account/identity.ts', 'Welcome auth: AuthMethod \u2014 email is session provenance without becoming a one-step AuthProvider'],
      ['src/domain/account/secureSession.ts', 'Welcome auth: a stored session may carry email provenance; any other unknown method is still refused'],
      ['src/store/AccountProvider.tsx', 'Welcome auth: expose settled (derived from the restore, never persisted) and the two email operations; account actions resolve to the state they ended in'],
      ['src/store/accountRuntimeInstance.ts', 'Welcome auth: compose the Supabase email port on the isolated provider client and hand it to the one account runtime'],
      ['src/features/welcome/model.ts', 'Welcome auth: two wiring additions the real backend forces \u2014 an invalid-or-expired code kind (Supabase answers both identically) and an optional attempt-failed notice'],
      ['src/features/welcome/copy.ts', 'Welcome auth: copy for those two additions, and the EX-01 Apple cross-platform disclosure reused word for word from the account feature'],
      ['src/features/welcome/WelcomeAuthShell.tsx', 'Welcome auth: pass the notice to the account choice'],
      ['src/features/welcome/views/AccountChoiceView.tsx', 'Welcome auth: one quiet line for a failed attempt, and the EX-01 disclosure where Apple is offered (never on a reconnect)'],
      ['src/features/welcome/views/OtpEntryView.tsx', 'Welcome auth: copy for the invalid-or-expired code kind'],
      ['tests/routeAccess.test.mjs', 'Welcome auth: the route table\u2019s spec, restated for identity in the first-run gate (settling, signed out, resolving, held, degraded, quarantine, deep links, no guest path, no welcome-seen flag)'],
      ['tests/platformParity/accountAccess.test.mjs', 'Welcome auth: PP-D04 / PP-D21 restated \u2014 Your Account is the surface after the first run, the entry is where a first sign-in runs and stays mounted, and signing out closes the app'],
      ['tests/support/store.mjs', 'Welcome auth: the route-access helper models a household held under an account, with the restore settled'],
      ['tests/support/rn-stub.tsx', 'Welcome auth: a BackHandler stand-in, so Android hardware Back can be pressed in a component test'],
      ['tests/today/lifecycle.test.mjs', 'Welcome auth: the onboarding guard is asked of a held household, and Today is never the entry for a signed-out device'],
      ['tests/monetization.test.mjs', 'Welcome auth: comment only \u2014 Your Account stays reachable after onboarding for status, reconnect and sign out'],
      ['tests/kids/boundaries.test.mjs', 'Welcome auth: the access input carries accountSettled'],
      ['tests/people/sync.test.mjs', 'Welcome auth: the access input carries accountSettled'],
      ['tests/hk-f01f13/accountSwitch.test.mjs', 'Welcome auth: the access input carries accountSettled'],
      ['tests/hk-f01f13/integratedJourney.test.mjs', 'Welcome auth: the access input carries accountSettled'],
      ['tests/meals/boundary.test.mjs', 'Welcome auth: check H\u2019s known-invalid cases are pinned against the extracted lane-register rule'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Welcome auth: check H repaired \u2014 the welcome frontend\u2019s change exempted every lane branch in HEAD\u2019s history from the holder check; only a lane that DECLARES and proves a stacked base now inherits, and its own claims are checked against that base. The unbuilt HK-AI-02 entry is removed; this lane is registered'],
    ],
  },
  {
    id: 'V2-EMAIL-PASSWORD (2026-10-08)',
    branch: 'feature/herkeys-email-password-20261008',
    // Stacked on the reviewed repair head, so this lane cannot claim its parent's repairs.
    base: '30511749a1f06682b913ec2e0da552688584245f',
    owned: [],
    migrations: ['supabase/migrations/20261009020000_herkeys_welcome_email_receipts.sql', 'supabase/migrations/20261009060000_v2_account_consents.sql'],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/store/accountRuntimeInstance.ts', 'Production welcome: reuse the authenticated account transport without copying sessions or app data'],
      ['src/store/AccountProvider.tsx', 'Production welcome: request only after account binding without blocking sign-in'],
      ['.github/workflows/v2-integration-validation.yml', 'Password auth: run the same repository gate against the stacked repair branch'],
      ['docs/builds/HK_EMAIL_PASSWORD_AUTH_20261008.md', 'Password auth: implementation, confirmation and runtime acceptance limits'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Password auth: register only this stacked branch and its actual changed files'],
      ['src/design/components/TextField.tsx', 'Password auth: masked input and password autofill props'],
      ['src/domain/account/accountRuntime.ts', 'Password auth: use the existing session adoption and account authority'],
      ['src/domain/account/emailPassword.ts', 'Password auth: result-only provider port'],
      ['src/features/account/WelcomeAuthFlow.tsx', 'Password auth: wire the additional method without storing credentials in flow state'],
      ['src/features/account/welcomeFlowModel.ts', 'Password auth: password step and confirmation/refusal states'],
      ['src/features/welcome/WelcomeAuthGalleryPreview.tsx', 'Password auth: provide inert gallery callbacks for the new step'],
      ['src/features/welcome/WelcomeAuthShell.tsx', 'Password auth: render the additional password screen'],
      ['src/features/welcome/copy.ts', 'Password auth: separate password sign-in and signup copy'],
      ['src/features/welcome/model.ts', 'Password auth: password step, callbacks and transient result notices'],
      ['src/features/welcome/views/AccountChoiceView.tsx', 'Password auth: offer password sign-in alongside existing providers'],
      ['src/features/welcome/views/EmailEntryView.tsx', 'Password auth: export the already registered keyboard behavior for reuse'],
      ['src/features/welcome/views/EmailPasswordView.tsx', 'Password auth: mounted-screen-only password input, signup confirmation and notices'],
      ['src/platform/emailPasswordProvider.ts', 'Password auth: isolated Supabase signUp/signInWithPassword adapter'],
      ['src/store/AccountProvider.tsx', 'Password auth: expose availability and the common runtime operation'],
      ['src/store/accountRuntimeInstance.ts', 'Password auth: compose the isolated provider client'],
      ['tests/accountRuntime.test.mjs', 'Password auth: shared session path and degraded-account signup refusal'],
      ['tests/emailOtpProvider.test.mjs', 'Password auth: retain the OTP provider source boundary with the new sibling'],
      ['tests/emailPassword.test.mjs', 'Password auth: session, confirmation and diagnostic redaction regressions'],
      ['tests/support/welcomeFlow/AccountProvider.tsx', 'Password auth: component host models password operations'],
      ['tests/welcomeAuthFlow.test.mjs', 'Password auth: wiring, confirmation and no credential persistence checks'],
      ['tests/welcomeAuthShell.test.mjs', 'Password auth: password screen choices and transient field behavior'],
    ],
  },
  {
    id: 'V2-AUDIT-LEGAL-AND-CI (2026-10-08)',
    // This repair is committed on the integrated line; no independent feature
    // branch claims the files. Check H still proves they are new here.
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['app/(app)/systems/index.tsx', 'V2 follow-up: deliberate Systems dashboard refinement already committed on the parent repair line; unrelated to Meals'],
      ['docs/builds/HK_V2_AI_DATA_PROCESSING_CONSENT_COPY.md', 'V2 follow-up: approved AI Data Processing disclosure copy, not an implementation of consent storage'],
      ['src/monetization/entitlement.ts', 'V2 follow-up: audited existing Her Keys Premium entitlement behavior; preserve internal her_keys_plus'],
      ['src/monetization/revenueCatClient.ts', 'V2 follow-up: audited existing RevenueCat client wiring without certifying live store products'],
      ['src/config/legal.ts', 'V2 audit: owner-published Her Keys Terms and Privacy PDF links for the account choice; public URLs only, no auth or backend mutation'],
      ['.github/workflows/v2-integration-validation.yml', 'V2 audit: the isolated pull-request gate for TypeScript, app tests, Expo and release identity; it deploys nothing'],
      ['docs/audits/HK_V2_STAGING_PRODUCTION_PARITY_GATE.md', 'V2 audit: the evidence and promotion contract; no live certification or deployment'],
      ['docs/audits/HK_V2_RUNTIME_CLOSEOUT_20261008.md', 'V2 closeout: dated live evidence, failures and owner dependencies; no environment certification'],
      ['docs/audits/v2-closeout-20261008/staging-schema.csv', 'V2 closeout: read-only canonical Staging catalog fingerprint; no user data'],
      ['docs/audits/v2-closeout-20261008/production-schema.csv', 'V2 closeout: read-only canonical Production catalog fingerprint; no user data'],
      ['docs/audits/v2-closeout-20261008/staging-migrations.csv', 'V2 closeout: complete Staging ledger versions and statement hashes'],
      ['docs/audits/v2-closeout-20261008/production-migrations.csv', 'V2 closeout: complete Production ledger versions and statement hashes'],
      ['docs/audits/v2-closeout-20261008/migration-comparison.json', 'V2 closeout: compare all repository migration names, versions and source hashes to live ledgers'],
      ['docs/audits/v2-closeout-20261008/function-hashes.json', 'V2 closeout: independently downloaded deployed function source hashes; no credentials'],
      ['docs/audits/v2-closeout-20261008/staging-anonymous-smoke.json', 'V2 closeout: public Auth control and live unauthenticated denials; no fixture or user data'],
      ['docs/audits/v2-closeout-20261008/android-build-runtime.json', 'V2 closeout: exact native build and APK identity plus observed launch and blocked authentication'],
      ['docs/audits/v2-closeout-20261008/android-launch.png', 'V2 closeout: installed Android empty-mode launch evidence without user data'],
      ['docs/audits/v2-closeout-20261008/android-account.png', 'V2 closeout: native account-choice and consent handoff evidence without user data'],
      ['docs/audits/v2-closeout-20261008/android-account.xml', 'V2 closeout: UI-tree-derived account controls for emulator QA; no authenticated user data'],
      ['package.json', 'V2 closeout: only the seven SDK 57 patch mismatches reported by the compatibility check'],
      ['package-lock.json', 'V2 closeout: lock compatible SDK 57 patches and their required dependencies'],
      ['tests/welcomeAuthFlow.test.mjs', 'V2 closeout: normalize CRLF before the existing token-storage source assertion on Windows'],
      ['src/domain/account/accountRuntime.ts', 'V2 closeout: adopt an authenticated existing household only on a pristine device; durable unhydrated namespace, no local merging'],
      ['src/store/composeAccountApp.ts', 'V2 closeout: a storage recovery fallback is not eligible for pristine-device adoption'],
      ['tests/accountRuntime.test.mjs', 'V2 closeout: adoption safety, durable failure recovery and populated-device refusal regressions'],
      ['tests/hk-ir01/syncComposition.test.mjs', 'V2 closeout: real production composition adopts, hydrates, persists and isolates a fresh device; scripted cloud evidence only'],
      ['eas.json', 'V2 closeout: explicit EAS environment selection and empty data mode on every build profile'],
      ['scripts/verify-release-identity.mjs', 'V2 closeout: EAS build hook also rejects missing or crossed backend targets before bundling'],
      ['tests/releaseIdentity.test.mjs', 'V2 closeout: negative build-target checks without credentials'],
      ['src/config/supabase.ts', 'V2 closeout: require the exact Her Keys HTTPS project host rather than accepting a host prefix'],
      ['tests/backendEnvironment.test.mjs', 'V2 closeout: reject spoofed project hosts and insecure backend URLs'],
    ],
  },
  {
    id: 'BUILD-2A (2026-10-12)',
    // Committed on the integrated line (integration/build2a-candidate, stacked on the PR #8 head f57aaee). No independent feature
    // branch claims these files; check H still proves each one is new here.
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/features/welcome/views/EmailEntryView.tsx', 'Build 2A: recovered commit 2641898 — padding keyboard avoidance on Android as well as iOS for the email entry and its siblings'],
      ['src/features/welcome/views/OtpEntryView.tsx', 'Build 2A: recovered commit 2641898 — the one-time-code screen keeps its actions above the Android keyboard'],
      ['docs/audits/HK_PLATFORM_PARITY_REGISTRY.json', 'Build 2A: PC-07 and PC-08 retired — the recovered keyboard repair removed the platform conditionals they approved'],
      ['docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md', 'Build 2A: parity report says PC-07 and PC-08 are retired, not approved differences'],
      ['tests/androidAuthKeyboard.test.mjs', 'Build 2A: proves every email/password/OTP/recovery screen uses padding keyboard avoidance under Platform.OS android'],
      ['package.json', 'Build 2A: six Expo SDK 57 patch versions published after the last green CI'],
      ['package-lock.json', 'Build 2A: minimized npm 10 lock — only what the six SDK patches require moves; reanimated and worklets untouched'],
      ['eas.json', 'Build 2A: development and preview profiles compile the mandatory consent gate like production'],
      ['scripts/verify-release-identity.mjs', 'Build 2A: the EAS build hook refuses any build without the consent gate flag'],
      ['tests/releaseIdentity.test.mjs', 'Build 2A: negative controls for an absent, false, mis-cased and empty consent-gate flag'],
      ['tests/productionConsentBuildProfile.test.mjs', 'Build 2A: every EAS profile must target a backend and compile the gate; server and client AI policy versions are pinned together'],
      ['docs/builds/HK_BUILD2A_SOURCE_CONVERGENCE.md', 'Build 2A: source lineage, ENTRY/EXIT results, verdicts and open owner decisions; no runtime change'],
      ['docs/audits/HK_BUILD2A_BACKEND_PARITY_20261012.md', 'Build 2A: read-only Staging/Production parity classification and consent/auth findings; nothing deployed'],
      ['docs/handoffs/HK_BUILD2A_REVENUECAT_CODEX_HANDOFF.md', 'Build 2A: RevenueCat source findings and the live configuration still to be verified; no purchase or dashboard change'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Build 2A: register this lane and its changed files'],
      ['.github/workflows/v2-integration-validation.yml', 'Build 2A: also run the existing gate when the candidate branch is pushed, so CI certifies the exact SHA (the dispatch route needs repository admin rights)'],
      // Premium BEFORE account choice (owner decision, Build 2A closeout): the offer records an intent only; checkout waits for a bound account and consent.
      ['src/features/welcome/model.ts', 'Build 2A Premium-first: PremiumChoice and the new/existing entry, a back rule that returns new users to the offer, and no purchase-shaped fields in the view state'],
      ['src/features/welcome/copy.ts', 'Build 2A Premium-first: the offer’s wording (nothing is purchased there) and the post-confirmation sign-in action'],
      ['src/features/welcome/views/PremiumIntroView.tsx', 'Build 2A Premium-first: Select Premium and Continue Free, equally visible, no RevenueCat'],
      ['src/features/welcome/views/EmailPasswordView.tsx', 'Build 2A Premium-first: after a sign-up awaiting email confirmation she can move to sign-in without backing out (which would drop her Premium decision)'],
      ['src/features/welcome/WelcomeAuthShell.tsx', 'Build 2A Premium-first: renders the offer with the intent callbacks and wires the post-confirmation sign-in action'],
      ['src/features/welcome/WelcomeAuthGalleryPreview.tsx', 'Build 2A Premium-first: the design gallery follows the same transitions as the live tree'],
      ['src/features/account/welcomeFlowModel.ts', 'Build 2A Premium-first: Get Started goes to the Premium offer; both decisions record an intent; an existing account skips it; back withdraws it'],
      ['src/features/account/WelcomeAuthFlow.tsx', 'Build 2A Premium-first: the welcome tree reports the intent upward and holds no paywall presenter, so nothing can be bought anonymously'],
      ['src/monetization/entitlement.ts', 'Build 2A Premium-first: the PremiumChoice type (an intent, never a purchase); the her_keys_plus identifier is unchanged'],
      ['src/monetization/PremiumCheckoutAfterConsent.tsx', 'Build 2A Premium-first: the one place a Premium intent is acted on — bound account, inside the consent gate, once, never blocking'],
      ['src/store/PremiumIntentContext.tsx', 'Build 2A Premium-first: in-memory holder for the welcome tree’s Premium intent; deliberately not persisted'],
      ['app/_layout.tsx', 'Build 2A Premium-first: mounts the intent holder and the checkout gate inside the consent gate and around the navigator'],
      ['app/index.tsx', 'Build 2A Premium-first: the entry route passes the intent callback to the welcome tree'],
      ['tests/welcomePremiumFlow.test.mjs', 'Build 2A Premium-first: state-machine, fuzz, checkout-gate and whole-journey tests (new user, free, existing user, interrupted signup, back, restore, sign-out, failure)'],
      ['tests/welcomeAuthFlow.test.mjs', 'Build 2A Premium-first: the first-run path now includes the Premium offer; back and key-set assertions follow'],
      ['tests/welcomeAuthShell.test.mjs', 'Build 2A Premium-first: offer and free-continuation tests, no-checkout scan of the welcome tree, back model, post-confirmation action scope'],
      ['tests/routeAccess.test.mjs', 'Build 2A Premium-first: the entry route pin carries the intent callback'],
      ['tests/meals/boundary.test.mjs', 'Build 2A: the BV6 lane accounting for app/_layout.tsx names this lane'],
      ['docs/builds/HK_BUILD2A_F01_F04_RECONCILIATION.md', 'Build 2A: disposition of every feature-specific commit on the local F01-F04 validation branches, with evidence; no runtime change'],
      ['docs/audits/HK_BUILD2A_PRODUCTION_CHANGE_PROPOSALS.md', 'Build 2A: Production changes P-1 to P-5 proposed with exact change, risk, rollback and evidence needed'],
      ['docs/audits/HK_BUILD2A_PRODUCTION_SERVICE_CLOSEOUT_20261013.md', 'Build 2A: owner-approved Production service closeout P-1 to P-5 with before/after values, sanitized evidence, rollback and open tests; no code change'],
      // iOS Build 2 candidate audit (audit/ios-build2-candidate): iOS-only repairs, each with its regression test.
      ['src/platform/appleProvider.ts', 'iOS audit IOS-D01: native Sign in with Apple is bound to a per-attempt nonce (SHA-256 digest to Apple, raw nonce to Supabase); fails closed without a secure random source'],
      ['tests/ios/appleNonce.test.mjs', 'iOS audit IOS-D01: the nonce contract, fail-closed and no-leak regressions'],
      ['tests/support/googleAuth/expo-crypto.mjs', 'iOS audit IOS-D01: node-backed expo-crypto stand-in for the identity-adapter tests'],
      ['tests/support/googleAuth/expo-apple-authentication.mjs', 'iOS audit IOS-D01: the Apple stub records each request and can reject it'],
      ['tests/support/googleAuth/register.mjs', 'iOS audit IOS-D01: redirect expo-crypto to its stand-in'],
      ['app.json', 'iOS audit IOS-D02: iOS-only keys (ios.infoPlist.UIUserInterfaceStyle and the splash plugin ios.dark override) make the app light-only as declared; Android resolves identically'],
      ['tests/ios/nativeConfig.test.mjs', 'iOS audit IOS-D02: the resolved iOS identity, entitlements, permission surface and light-only appearance'],
      ['src/design/components/Screen.tsx', 'iOS audit IOS-D04: iOS-only automaticallyAdjustKeyboardInsets on the shared scroll container'],
      ['src/features/lifeAdmin/OcrReviewScreen.tsx', 'iOS audit IOS-D04: keyboard-inset aware sheet scroll region'],
      ['src/features/lifeAdmin/RecordSheet.tsx', 'iOS audit IOS-D04: keyboard-inset aware sheet scroll region'],
      ['src/features/lifeAdmin/RecordTaskSheet.tsx', 'iOS audit IOS-D04: keyboard-inset aware sheet scroll region'],
      ['src/features/meals/MealSheet.tsx', 'iOS audit IOS-D04: keyboard-inset aware sheet scroll region'],
      ['src/features/meals/MealTaskSheet.tsx', 'iOS audit IOS-D04: keyboard-inset aware sheet scroll region'],
      ['src/features/money/MoneySheet.tsx', 'iOS audit IOS-D04: keyboard-inset aware sheet scroll region'],
      ['tests/ios/keyboardInsets.test.mjs', 'iOS audit IOS-D04: every input-hosting scroll view is keyboard-inset aware on iOS; the unscrolled-sheet gap is registered'],
      ['.github/workflows/v2-integration-validation.yml', 'iOS audit: the existing gate also runs on the audit branch push so the exact pushed SHA is certified by CI; trigger list only, no step changed'],
      ['docs/audits/HK_IOS_BUILD2_CANDIDATE_AUDIT_20261013.md', 'iOS audit: evidence, the three defect registers, the Supabase and Render findings and the release decisions; no runtime change'],
      // F01-F04 reconciliation (the local validate/hk-ir01-f0N branches): each repair below was ported onto this tree and tested here.
      ["scripts-dev/f02-oda-mutation-check.cjs", "Build 2A F02 reconciliation: the OD-A test-the-test (six mutants of the title-never-travels and unnamed-reading guards), recovered from validate/hk-ir01-f02"],
      ["src/features/calendar/copy.ts", "Build 2A F03 reconciliation: acceptance is not coverage while the load still needs her, duration knowledge, and gone prerequisites in Calendar (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/capacity.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/collect.ts", "Build 2A F03 reconciliation: acceptance is not coverage while the load still needs her, duration knowledge, and gone prerequisites in Calendar (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/conflicts.ts", "Build 2A F03 reconciliation: acceptance is not coverage while the load still needs her, duration knowledge, and gone prerequisites in Calendar (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/durationBasis.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/geometry.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/projectCalendar.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/revision.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/structural.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/calendar/model/types.ts", "Build 2A F03 reconciliation: Calendar carries how far a duration is known and says only as much (HA-010, recovered from validate/hk-ir01-f03)"],
      ["src/features/systems/ai/systemProposalTypes.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/commands/draft.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/commands/saveDraft.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/copy.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/editor/SystemEditor.tsx", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/editor/useSystemEditor.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/model/fingerprint.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/model/subject.ts", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/systems/ui/SystemDetail.tsx", "Build 2A F04 reconciliation: a System names the child it is about, scope follows it, and a stale editor is refused (HA-011, recovered from validate/hk-ir01-f04)"],
      ["src/features/talk-it-out/capture/CaptureCards.tsx", "Build 2A F02 reconciliation: a reading that arrives unnamed must be named before it is saved (OD-A, recovered from validate/hk-ir01-f02)"],
      ["src/features/talk-it-out/capture/coordinator.ts", "Build 2A F02 reconciliation: a reading that arrives unnamed must be named before it is saved (OD-A, recovered from validate/hk-ir01-f02)"],
      ["src/features/talk-it-out/capture/routing.ts", "Build 2A F02 reconciliation: high-stakes wording is routed to the capture guard, never into Discovery (audit repair, recovered from validate/hk-ir01-f02)"],
      ["src/features/talk-it-out/capture/viewModel.ts", "Build 2A F02 reconciliation: a reading that arrives unnamed must be named before it is saved (OD-A, recovered from validate/hk-ir01-f02)"],
      ["src/features/today/SyncNotice.tsx", "Build 2A F01 reconciliation: the sync notice never says \"0 changes need your attention\" (recovered from validate/hk-ir01-f01)"],
      ["src/features/today/model/canWait.ts", "Build 2A F01 reconciliation: Today speaks only of live prerequisites; a removed, archived or missing one is never \"needed\" and never \"done\" (HA-009, recovered from validate/hk-ir01-f01)"],
      ["src/features/today/model/phrases.ts", "Build 2A F01 reconciliation: the neutral gone-prerequisite line (HA-009) and the duration wording (HA-010), recovered from validate/hk-ir01-f01"],
      ["src/features/today/model/requirements.ts", "Build 2A F01 reconciliation: Today speaks only of live prerequisites; a removed, archived or missing one is never \"needed\" and never \"done\" (HA-009, recovered from validate/hk-ir01-f01)"],
      ["src/features/today/model/upcoming.ts", "Build 2A F01 reconciliation: Today speaks only of live prerequisites; a removed, archived or missing one is never \"needed\" and never \"done\" (HA-009, recovered from validate/hk-ir01-f01)"],
      ["src/features/today/syncNoticeLine.ts", "Build 2A F01 reconciliation: the sync notice never says \"0 changes need your attention\" (recovered from validate/hk-ir01-f01)"],
      ["tests/calendarActionsUi.test.mjs", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/calendarDurationKnowledge.test.mjs", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/calendarPrerequisites.test.mjs", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/calendarProjection.test.mjs", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/calendarWeek.test.mjs", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/render/day-AJ.txt", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/render/day-AK.txt", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/render/preview-O-shorten.txt", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/A.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/AC.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/AD.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/AF.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/AJ.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/AK.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/B.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/C.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/D.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/E.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/F.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/G.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/H.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/I.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/J.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/K.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/L.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/M.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/N.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/O.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/P.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/Q.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/R.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/calendar/scenarios/R.week.json", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/fixtures/systems/scenarios/AI-legacy-edit.evidence.json", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/fixtures/systems/scenarios/H-child-subject.evidence.json", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/fixtures/systems/scenarios/H-child-unavailable.evidence.json", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/hk-ir01/f04SystemsSync.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/support/calendarScenarios.mjs", "Build 2A F03 reconciliation: Calendar duration-knowledge and gone-prerequisite scenarios, fixtures and tests (HA-009, HA-010, recovered from validate/hk-ir01-f03)"],
      ["tests/support/captureAccountWorld.mjs", "Build 2A F02 reconciliation: Feature 02 through the account composition, second-device round trip and duration provenance (OD-A, recovered from validate/hk-ir01-f02)"],
      ["tests/systems/audits.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/scenarios.lifecycle.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/scenarios.write.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/subject.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/support/canon.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/support/manifest.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/ui.detail.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/ui.editor.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/systems/ui.subject.test.mjs", "Build 2A F04 reconciliation: System subject tests, evidence and second-device / restart round trips (HA-011, recovered from validate/hk-ir01-f04)"],
      ["tests/talkItOutCapture.account.test.mjs", "Build 2A F02 reconciliation: Feature 02 through the account composition, second-device round trip and duration provenance (OD-A, recovered from validate/hk-ir01-f02)"],
      ["tests/talkItOutCapture.duration.test.mjs", "Build 2A F02 reconciliation: Feature 02 through the account composition, second-device round trip and duration provenance (OD-A, recovered from validate/hk-ir01-f02)"],
      ["tests/talkItOutCapture.roundtrip.test.mjs", "Build 2A F02 reconciliation: Feature 02 through the account composition, second-device round trip and duration provenance (OD-A, recovered from validate/hk-ir01-f02)"],
      ["tests/talkItOutCapture.routing.test.mjs", "Build 2A F02 reconciliation: high-stakes wording is routed to the capture guard, never into Discovery (audit repair, recovered from validate/hk-ir01-f02)"],
      ["tests/today/corpus.mjs", "Build 2A F01 reconciliation: recovered Today tests (gone prerequisites, duration wording), adapted to the candidate's stricter One Move selection (recovered from validate/hk-ir01-f01)"],
      ["tests/today/durationWording.test.mjs", "Build 2A F01 reconciliation: recovered Today tests (gone prerequisites, duration wording), adapted to the candidate's stricter One Move selection (recovered from validate/hk-ir01-f01)"],
      ["tests/today/retiredPrerequisites.test.mjs", "Build 2A F01 reconciliation: recovered Today tests (gone prerequisites, duration wording), adapted to the candidate's stricter One Move selection (recovered from validate/hk-ir01-f01)"],
      ["tests/today/syncNotice.test.mjs", "Build 2A F01 reconciliation: the sync notice never says \"0 changes need your attention\" (recovered from validate/hk-ir01-f01)"],
    ],
  },
  {
    id: 'HK-BUILD2B-ANDROID (Android candidate audit)',
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/design/components/Button.tsx', 'B2B-A02: only Android compact buttons receive a 48dp minimum height; iOS/web, callbacks and business behavior are unchanged; platformParity/androidButtonTarget regression verifies the boundary'],
    ],
  },
  {
    id: 'HK-BUILD2B-SHARED (authorized shared integration closeout)',
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/features/systems/editor/SystemEditor.tsx', 'B2B-N01: expose only existing eligible child/household choices through setSubject, selected state and unavailable-child notice; no domain changes'],
      ['src/features/systems/editor/useSystemEditor.ts', 'B2B-N01: retire the stale integration-placement comment; existing choice and command behavior unchanged'],
      ['app/sign-in.tsx', 'B2B-N02: persistent account restore through existing entitlement boundary, expected UUID, single-flight and account-tagged feedback; no Welcome flow change'],
      ['src/features/account/AccountPanel.tsx', 'B2B-N02: restore/loading/outcome control and scrollable persistent account panel; no account/consent business rule change'],
      ['src/monetization/RevenueCatProvider.tsx', 'B2B-N02: pass optional expected account UUID through the existing restore boundary; canonical entitlement refresh preserved'],
      ['src/monetization/revenueCatClient.ts', 'B2B-N02: verified native SDK account UUID and serialized identity-sensitive transactions prevent anonymous/stale-account restore and entitlement leakage; no remote product/transfer policy change'],
      ['docs/release/BUILD2B_RELEASE_POLICY_PROPOSAL.md', 'B2B-N04: reviewable one-branch release-policy proposal only; owner approval required before applying it'],
      ['docs/audits/HK_BUILD2B_SHARED_REPAIR_LEDGER.md', 'Build 2B shared closeout: per-defect repair commits, source evidence, restoration scope and internal-versus-store/runtime blockers'],
      ['docs/builds/HK_BUILD2B_SHARED_INTEGRATION_CLOSEOUT.md', 'Build 2B shared closeout: source handoff, authorized changes and release-policy awaiting-owner status'],
    ],
  },
  {
    id: 'HK-BUILD2-SHARED-CONSUMER (shared consumer blocker repair)',
    branch: null,
    owned: [],
    migrations: [],
    schemas: [],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['src/monetization/useRestorePurchases.ts', 'SC-02: reusable account-level Restore Purchases hook over the existing entitlement boundary (expected UUID, single-flight, owner-tagged feedback); extracted from app/sign-in.tsx with no behavior change'],
      ['src/features/talk-it-out/capture/fixForm.ts', 'SC-06: pure height rule for the capture Fix sheet scroll area (bounded by window height and font scale); no capture, approval or revision semantics change'],
      ['tests/talkItOutCapture.ui.test.mjs', 'SC-06: Fix sheet structure, small-screen and large-text regression; existing capture/apply semantics tests unchanged'],
      ['tests/systems/subject.sync.test.mjs', 'SC-01: pins the System child association through the existing sync projection/apply boundary; tests only'],
      ['src/features/consent/ConsentFlow.tsx', 'SC-05: fail-closed recovery (Try again, Sign out, bounded read) and account-keyed consent state so token rotation never re-checks or unmounts the app; no consent policy, receipt or ledger change'],
      ['tests/consentRecovery.test.mjs', 'SC-05: consent gate recovery, fail-closed, timeout and session-ownership regression; tests only'],
      ['tests/support/consentGate/stubs.mjs', 'SC-05: scripted ledger/account/notification doubles for the real consent gate; tests only'],
      ['app/(app)/systems/index.tsx', 'SC-03: the Premium upsell card words every paywall outcome (unavailable, failed, cancelled); no entitlement or gating change'],
      ['app/onboarding/plus.tsx', 'SC-03: onboarding Premium step words every paywall outcome and stops listing benefits no feature or backend delivers; onboarding resolution policy unchanged'],
      ['src/monetization/PremiumCheckoutAfterConsent.tsx', 'SC-03: dismissible outcome banner after the post-consent checkout; intent consumption, placement and never-blocking behavior unchanged'],
      ['src/monetization/paywallFeedback.ts', 'SC-03: pure paywall-outcome to words mapping; no SDK text is shown'],
      ['src/monetization/usePaywallAction.ts', 'SC-03: single-flight paywall presentation hook over the entitlement boundary; grants nothing'],
      ['src/monetization/PaywallNoticeView.tsx', 'SC-03: the one presentational notice for a paywall outcome'],
      ['tests/premiumFeedback.test.mjs', 'SC-03: Premium feedback, post-consent checkout, and benefit-audit regression guards; tests only'],
      ['tests/support/premium/stubs.mjs', 'SC-03: scripted entitlement/onboarding/Systems-hub doubles; tests only'],
      ['docs/release/patches/build2-release-branch-allowlist.patch', 'SC-07: verified, NOT applied, one-literal release-branch allowlist patch with regression tests; owner approval required before it is applied anywhere'],
      ['docs/release/BUILD2_RELEASE_POLICY_UPDATE.md', 'SC-07: release:preflight investigation and the approval procedure for the prepared patch; no policy change'],
      ['docs/audits/HK_BUILD2_SHARED_CONSUMER_REPAIR_LEDGER.md', 'SC-01..SC-07: per-repair record, Premium benefit map, owner decision register and unresolved items'],
      ['docs/builds/HK_BUILD2_SHARED_CONSUMER_HANDOFF.md', 'Shared consumer repair: deliverable verdicts, gate evidence and the convergence handoff'],
      ['.github/workflows/v2-integration-validation.yml', 'SC-07: exact-SHA CI push trigger for the shared consumer repair branch (remove with the branch)'],
      ['tests/platformParity/returningUserCopy.test.mjs', 'SC-04: pins account-panel copy to the implemented pristine-device adoption rule; lists the Welcome-owned strings it deliberately does not change; tests only'],
    ],
  },
  {
    id: 'HK-PREMIUM-STAGE1 (Her Keys Premium Stage 1)',
    // Committed on feature/herkeys-premium-stage1 (off c660e59), which already contains the integration lanes registered above: naming the branch here
    // would make check H report every integration claim as "already held by this branch". So it is registered like the other lanes committed on the line.
    branch: null,
    owned: [
      /^src\/domain\/premium\//, /^src\/features\/(momentum|smart-inbox)\//, /^src\/features\/daily-load\/premium\//,
      /^src\/monetization\/(PremiumStateProvider\.tsx|premium[A-Z]\w+\.ts)$/,
      /^supabase\/migrations\/2026101512\d+_premium_entitlement_foundation\.sql$/, /^supabase\/migrations\/2026101513\d+_premium_decision_ledger\.sql$/,
      /^supabase\/migrations\/20261015140000_premium_stale_projection_guard\.sql$/,
      /^supabase\/tests\/(8[23]-premium|helpers\/30-premium|premium-|run-premium)/,
      /^tests\/(premium|premiumDomain)\//, /^tests\/support\/(premium\/harness\.mjs|premiumDomain\.mjs|premiumLedger\.mjs)$/,
      /^docs\/premium\//, /^scripts-dev\/smart-inbox-/,
    ],
    // Additive Premium-only tables and functions, created by the two migrations above and never synced: they are server authority over entitlement,
    // usage and receipts, not household data, so no sync kind, root collection or domain schema is added.
    migrations: [
      'supabase/migrations/20261015120000_premium_entitlement_foundation.sql',
      'supabase/migrations/20261015130000_premium_decision_ledger.sql',
      // This engineering-lane migration preserves every old migration and only tightens trusted paid-state read authorization.
      'supabase/migrations/20261015140000_premium_stale_projection_guard.sql',
    ],
    // SavedReportSchema validates a Momentum review snapshot stored as a decision-ledger receipt (aggregate counts and typed references). It is a
    // receipt-reader schema, not a household entity: nothing in AppState, no collection and no sync kind uses it.
    schemas: ['SavedReportSchema'],
    rootCollections: [],
    syncKinds: [],
    shared: [
      ['supabase/tests/migration-chain.mjs', 'Premium Stage 1 engineering: register the additive provider-freshness authorization guard in the exact canonical migration chain for disposable DB, upgrades, and version governance'],
      ['tests/migrationChain.test.mjs', 'Premium Stage 1 engineering: assert the new source-only paid freshness migration is explicitly owned and ordered without editing already applied SQL'],
      ['src/features/talk-it-out/capture/CaptureContext.tsx', 'Premium Stage 1 (Smart Inbox): the capture provider hands the coordinator an optional Premium reader read from a tiny context (null where Premium is not mounted); Free capture imports nothing from the Premium provider'],
      ['src/features/talk-it-out/capture/types.ts', 'Premium Stage 1 (Smart Inbox): two assumption codes (premium-reading, possible-duplicate) so a Premium reading and a possible duplicate are shown as assumptions, never as something she said'],
      ['tests/support/captureWorld.mjs', 'Premium Stage 1 (Smart Inbox): the capture test world accepts an optional enhancer; every existing suite passes none'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Premium Stage 1: register this lane and its changed files; check G exempts the branch being scanned (the line under test), exactly as it exempts the Meals line, so a CI push checkout is not reported as its own sibling — every other branch is still judged by ancestry; the scan sets process.exitCode instead of calling process.exit(), because its --json output (157 KB) was cut off mid-string on a Linux pipe in CI'],
      ['.github/workflows/v2-integration-validation.yml', 'Premium Stage 1: exact-SHA CI push trigger for the Premium branch (remove with the branch)'],
      ['tests/meals/boundary.test.mjs', 'Premium Stage 1: [BM4] pins that check G exempts the branch being scanned and nothing else'],
    ],
  },

{
  id: 'HK-V2-PREMIUM-PASS-A (owner-approved client convergence)',
  branch: null,
  owned: [/^docs\/audits\/HK_V2_PREMIUM_/, /^docs\/audits\/v2-premium-pass-a-checkpoint[123]\//],
  migrations: [], schemas: [], rootCollections: [], syncKinds: [],
  shared: [
    ['app/_layout.tsx', 'Pass A: compose unchanged deletion lifecycle gate with Premium/auth/consent providers; actor-bound intent and synchronous processing fence; preserve protected navigation'],
    ['app/sign-in.tsx', 'Pass A: combine deletion Settings entry with one reusable Restore Purchases control and contradictory-action hold'],
    ['app/onboarding/plus.tsx', 'Pass A: route to the single Account restore control instead of mounting a second custom transaction control'],
    ['src/features/account/AccountPanel.tsx', 'Pass A: restore-control slot without duplicating the legacy restore action; preserve new-phone copy and Privacy & Data'],
    ['src/monetization/RevenueCatProvider.tsx', 'Pass A: clear SDK presentation on every identity generation; discard late purchase/offering results'],
    ['src/monetization/revenueCatClient.ts', 'Pass A: synchronous identity invalidation before queued native operations; stale generation and exact UUID guard'],
    ['src/monetization/PremiumStateProvider.tsx', 'Pass A: reset whole consumer subtree per actor/household; fence stale ledger, authorization and extraction callbacks'],
    ['src/monetization/premiumController.ts', 'Pass A: disposal discards server snapshot and prevents old verification work'],
    ['src/monetization/useRestorePurchases.ts', 'Pass A: distinguish a store restore from server confirmation in user copy'],
    ['src/store/PremiumIntentContext.tsx', 'Pass A: retain a new-user choice through first identity binding only; clear on sign-out and account switch'],
    ['src/features/daily-load/premium/usePremiumDailyLoad.ts', 'Pass A: fence asynchronous canonical mutation on current actor/lifecycle, without changing review or reschedule rules'],
    ['tests/premium/clientProvider.test.mjs', 'Pass A: every-render privacy, same-household A-B-A replay, lifecycle denial, restored verification and late-purchase regressions'],
    ['tests/premium/clientState.test.mjs', 'Pass A: exact server/client enum comparison accepts LF/CRLF delimiters and still fails missing types or changed sets'],
    ['tests/productionConsentBuildProfile.test.mjs', 'Pass A: stricter mandatory bound-account consent guard rejects environment-conditional bypass'],
    ['tests/platformParity/restoreIdentity.test.mjs', 'Pass A: mounted provider clears on identity change; stricter late-restore rejection'],
    ['tests/welcomePremiumFlow.test.mjs', 'Pass A: intent follows first bound identity only and cannot survive sign-out or switch'],
    ['tests/premiumFeedback.test.mjs', 'Pass A: onboarding navigation reaches the one Account restore control; real route is stubbed at platform boundary'],
    ['tests/support/premium/stubs.mjs', 'Pass A: script the router boundary for the existing onboarding surface tests'],
    ['tests/meals/boundary.test.mjs', 'Pass A: pin reviewed exact Premium ancestry import and reject advanced/unrelated branch tips'],
    ['tests/platformParity/persistentRestore.test.mjs', 'Pass A: Settings has exactly one restore control and reachable deletion entry'],
    ['.gitattributes', 'Pass A: preserve both migration families LF pins'],
    ['supabase/config.toml', 'Pass A: retain both function inventories and existing JWT flags; no hosted configuration mutation'],
    ['supabase/tests/migration-chain.mjs', 'Pass A: combine both reviewed migration registries in strict version order; no SQL edits'],
    ['tests/migrationChain.test.mjs', 'Pass A: pin combined migration sequence and distinct non-sync authorities without weakening ownership checks'],
    ['package.json', 'Pass A: import deletion-owner PGlite dependency and minimal Expo SDK 57 compatible patches'],
    ['package-lock.json', 'Pass A: exact dependency parity for deletion tests and Expo compatibility repair; inspect native transitive graph'],
    ['scripts-dev/meals-boundary-scan.cjs', 'Pass A: register only this reviewed client/documentation integration scope; keep ancestry, privilege and release guards intact'],
    ['.github/workflows/v2-integration-validation.yml', 'Pass A: run the unchanged mandatory validation steps for the exact integration SHA'],
    ['.github/workflows/account-deletion-validation.yml', 'Pass A: run the unchanged deletion source-validation steps for the exact integration SHA'],
  ],
},
{
  "id": "V2-POST-PASSWORD (integrated legal/email repairs)",
  "branch": null,
  "owned": [],
  "migrations": [],
  "schemas": [],
  "rootCollections": [],
  "syncKinds": [],
  "shared": [
    [
      "eas.json",
      "V2 production release candidate: require versioned legal and AI consent on shipping and smoke APK profiles"
    ],
    [
      "tests/productionConsentBuildProfile.test.mjs",
      "V2 production profile: CI verifies mandatory legal/AI gate and prevents shipping client secrets"
    ],
    [
      "supabase/email-templates/herkeys-confirm-signup.html",
      "V2 signup email: versioned branded Supabase confirmation link, never direct client credentials"
    ],
    [
      "docs/builds/HK_V2_SMOKE_P0_P1_CLOSEOUT_20261009.md",
      "V2 P0/P1 closeout: precise production SMTP, redirects, secret activation, emulator stability and consent evidence handoff"
    ],
    [
      "supabase/migrations/20261009060000_v2_account_consents.sql",
      "V2 consent: additive account-scoped audit ledger with restrictive RLS, append-only columns, and server-authoritative timestamps"
    ],
    [
      "supabase/tests/migration-chain.mjs",
      "V2 consent: register the new independent additive ledger migration in the canonical backend harness"
    ],
    [
      "tests/migrationChain.test.mjs",
      "V2 consent: extend strict post-certification migration registry with consent ledger"
    ],
    [
      ".gitattributes",
      "V2 consent: retain LF migration pin without modifying previously applied migrations"
    ],
    [
      "tests/consentDatabaseGovernance.test.mjs",
      "V2 consent: assert private append-only ledger structure, client column restrictions, and explicit account-bound policies"
    ],
    [
      "docs/builds/HK_V2_PRODUCTION_ANDROID_SMOKE_20261008.md",
      "V2 Android emulator smoke: new later-lane execution contract for internal Production-backend APK, one authorized disposable account, real signup and recovery email evidence, and fail-closed launch gates; no Meals-domain change"
    ],
    [
      ".gitattributes",
      "Production transactional email: pin the reviewed new migration LF for reproducibility"
    ],
    [
      "supabase/tests/migration-chain.mjs",
      "Production transactional email: register new additive ledger migration in the canonical ordered harness"
    ],
    [
      "tests/migrationChain.test.mjs",
      "Production transactional email: assert newest migration is tracked without altering certified historical migrations"
    ],
    [
      "tests/hk-f01f13/support/account-runtime-instance-stub.mjs",
      "Production transactional email: inert welcome operation in unconfigured screen test stub"
    ],
    [
      "tests/localNotificationArchitecture.test.mjs",
      "Production transactional email: whitelist email-only Edge Function after verifying no remote push behavior"
    ],
    [
      "supabase/migrations/20261009020000_herkeys_welcome_email_receipts.sql",
      "Production welcome: idempotent per-account service-role delivery ledger, not a Meals change"
    ],
    [
      "supabase/functions/herkeys-welcome-email/index.ts",
      "Production welcome: one verified new account, JWT and project checks, secret-only server Resend sender"
    ],
    [
      "supabase/email-templates/herkeys-recovery.html",
      "Production recovery: Supabase Auth six-digit token template formatted with Her Keys branding"
    ],
    [
      "src/platform/welcomeEmailClient.ts",
      "Production welcome: account-bound client requests cannot send from Staging or another backend"
    ],
    [
      "tests/welcomeEmailClient.test.mjs",
      "Production welcome: backend identity restrictions and idempotent server guard regression tests"
    ],
    [
      "docs/builds/HK_V2_PRODUCTION_EMAIL_INTEGRATION.md",
      "Production email: verified sender, SMTP and secrets activation plan, honest deployment evidence"
    ],
    [
      "supabase/functions/herkeys-ai/index.ts",
      "V2 consent: staging-activated Edge Function checks latest account-owned AI opt-in before transferring Gemini request"
    ],
    [
      "app/_layout.tsx",
      "V2 onboarding: stage account-scoped mandatory consent check before protected navigation, activation blocked until Staging ledger verified"
    ],
    [
      "src/domain/consent.ts",
      "V2 consent: current-version mandatory and optional decisions with fail-closed AI default"
    ],
    [
      "src/platform/consentBackend.ts",
      "V2 consent: isolated account-scoped ledger client and acknowledgment-before-progress verification"
    ],
    [
      "src/features/consent/ConsentFlow.tsx",
      "V2 consent: explicit Terms, Privacy, adult declaration, optional AI choice and permission explanation"
    ],
    [
      "tests/consent.test.mjs",
      "V2 consent: reject stale policy and absent AI choices; latest revocation wins"
    ],
    [
      "docs/builds/HK_V2_CONSENT_SCHEMA_STAGING_BLUEPRINT.sql",
      "V2 consent: unapplied Staging ledger blueprint with append-only account RLS and server-owned timestamps"
    ],
    [
      "src/platform/herKeysAiClient.ts",
      "V2 consent: with staged gate enabled, deny external AI invocation absent current affirmative consent"
    ],
    [
      "src/platform/emailOtpProvider.ts",
      "V2 recovery: put code verification beside existing OTP transport, using an isolated temporary session"
    ],
    [
      "docs/audits/HK_PLATFORM_PARITY_REGISTRY.json",
      "iOS Apple blocker: register PC-09 so the platform check cannot silently hide the native Apple button"
    ],
    [
      "docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md",
      "iOS Apple blocker: report PC-09 and pending physical-device certification"
    ],
    [
      "src/platform/passwordRecoveryProvider.ts",
      "Password recovery: dedicated ephemeral non-persisted Supabase client, recovery OTP verified before update, local-only session close"
    ],
    [
      "tests/passwordRecovery.test.mjs",
      "Password recovery: rejection of premature changes, invalid codes, temporary session disposal, non-enumerating request behavior"
    ]
  ]
},
{
  "id": "HK-ACCOUNT-DELETION (autonomous lifecycle)",
  "branch": null,
  "owned": [/^supabase\/migrations\/20261014002726_account_deletion_lifecycle\.sql$/,/^docs\/account-deletion\//,/^tests\/accountDeletion\//,/^src\/domain\/account\/deletion\.ts/,/^src\/store\/deletionRuntimeInstance\.ts/,/^src\/features\/account\/DeletionGate\.tsx/,/^src\/features\/account\/DeleteAccountPanel\.tsx/,/^supabase\/functions\/request-account-deletion\//,/^supabase\/functions\/restore-account\//,/^supabase\/functions\/resend-restoration-email\//,/^supabase\/functions\/deletion-status\//,/^supabase\/functions\/process-account-deletions\//,/^supabase\/functions\/monitor-account-deletions\//,/^supabase\/functions\/capture-apple-credential\//,/^supabase\/functions\/begin-web-deletion\//,/^supabase\/functions\/_shared\/deletion/,/^supabase\/functions\/deno\./,/^supabase\/tests\/deletion-database\.mjs/,/^supabase\/blueprints\/account_deletion_scheduler\.sql/,/^\.github\/workflows\/account-deletion/],
  "migrations": [
    "supabase/migrations/20261014002726_account_deletion_lifecycle.sql",
    "supabase/migrations/20261014012518_account_deletion_auth_reconciliation.sql"
    ,"supabase/migrations/20261014014020_account_deletion_terminal_identity.sql"
    ,"supabase/migrations/20261014014620_account_deletion_proof_retention.sql"
    ,"supabase/migrations/20261014015835_account_deletion_cancelled_history_cleanup.sql"
    ,"supabase/migrations/20261014021410_account_deletion_shared_provider_retry.sql"
    ,"supabase/migrations/20261014112400_account_deletion_orphan_shared_ownership.sql"
    ,"supabase/migrations/20261014113517_account_deletion_household_lock.sql"
    ,"supabase/migrations/20261019144729_account_deletion_v2_resource_certification.sql"
    ,"supabase/migrations/20261019151501_account_deletion_optional_welcome_inventory.sql"
    ,"supabase/migrations/20261019152629_account_deletion_overdue_request_monitor.sql"
    ,"supabase/migrations/20261019153801_account_deletion_private_household_owners.sql"
  ],
  "schemas": [],
  "rootCollections": [],
  "syncKinds": [],
  "shared": [['supabase/blueprints/staging-deletion-fixture.ts', 'Temporary HMAC-authenticated Staging fixture harness; forbidden in Production.'],
    ['supabase/migrations/20261019144729_account_deletion_v2_resource_certification.sql', 'Deletion V2: explicit Premium/private schema census, independent terminal recount and synthetic-only scoped testing; no Premium computation gate or Meals mutation.'],
    ['supabase/migrations/20261019151501_account_deletion_optional_welcome_inventory.sql', 'Deletion V2: welcome receipt ledger is intentionally Production-only; classify its absent Staging variant without skipping any required resource.'],
    ['supabase/migrations/20261019152629_account_deletion_overdue_request_monitor.sql', 'Deletion V2: monitor overdue requests even while the destructive switch is off; no scheduler activation.'],
    ['supabase/migrations/20261019153801_account_deletion_private_household_owners.sql', 'Deletion V2: retain another former adult private receipt when it is the only surviving evidence of household ownership.'],
    ['supabase/blueprints/staging-deletion-v2-certification.sql', 'Temporary Staging-only service RPC validates owned fixtures and limits destructive tests to an expiring allowlist; removed after use.'],
    ['supabase/blueprints/staging-deletion-v2-certification.ts', 'Temporary HMAC Staging fixture journey exercises deployed deletion endpoints with synthetic accounts; retired after use.'],
    ['tests/accountRuntime.test.mjs', 'Deletion V2: delayed actor-scoped sign-out preserves a replacement authentication attempt and credential.'],
    ['src/domain/account/deletionRuntime.ts', 'Deletion V2: injectable runtime with account-switch fencing at asynchronous boundaries.'],
    ['src/domain/account/accountRuntime.ts', 'Deletion V2: optional expected-account sign-out refuses ending a replacement identity.'],
    ['src/platform/secureStore.ts', 'Deletion V2: serialize shared native key operations across adapter instances to preserve replacement credentials.'],
    ['src/platform/localNotifications.ts', 'Deletion V2: serialize reminder scheduling/cancellation so pending account reminders cannot reappear after cancellation.'],
    ['src/store/LocalNotificationProvider.tsx', 'Deletion V2: cancel reminders while deletion restricts account access.'],
    ['tests/premiumFeedback.test.mjs', 'Deletion V2: classify the exact cleanup-only migration and assert it never gates deletion on entitlement.'],
    ['.github/workflows/v2-integration-validation.yml', 'Deletion V2: run the unchanged full integration gate on the isolated repair branch exact SHA.'],
    ['scripts-dev/deletion-watchdog.mjs', 'Deletion Phase 2 (DEL-P2-005): independent external watchdog for the deletion monitor; reads aggregate health only.'],
    ['.github/workflows/account-deletion-watchdog.yml', 'Deletion Phase 2 (DEL-P2-005): scheduled external watchdog, inert until the owner enables it and adds the worker-key secret.'],
    ['supabase/migrations/20261014012518_account_deletion_auth_reconciliation.sql', 'Additive session-revocation reconciliation verified against hosted Auth behavior.'],
    ['supabase/migrations/20261014014020_account_deletion_terminal_identity.sql', 'Preserve receipt-to-namespace proof and reject deleted Auth identities.'],
    ['supabase/migrations/20261014014620_account_deletion_proof_retention.sql', 'Apply owner-approved 365-day minimal terminal proof and daily expiry.'],
    ['supabase/migrations/20261014015835_account_deletion_cancelled_history_cleanup.sql', 'Remove cancelled account-linked deletion history when a later purge completes.'],
    ['supabase/migrations/20261014021410_account_deletion_shared_provider_retry.sql', 'Continue independent provider retries while explicit shared review remains pending.'],
    ['supabase/migrations/20261014112400_account_deletion_orphan_shared_ownership.sql', 'Preserve another adult ownership even after membership removal; never infer transfer consent.'],
    ['supabase/migrations/20261014113517_account_deletion_household_lock.sql', 'Serialize ownership classification with concurrent household membership/content insertion.'],
    ['supabase/functions/expire-account-deletion-proofs/index.ts', 'HMAC-authenticated daily expiry of minimal terminal proof; no customer purge authority.'],
    ['supabase/blueprints/account_deletion_retention_scheduler_upgrade.sql', 'Disabled daily retention scheduler upgrade for an existing lifecycle installation.'],
    ['supabase/blueprints/staging_deletion_storage_fixture.sql', 'Staging-only marked disposable-account upload policy; explicit teardown.'],
    ['supabase/blueprints/staging_deletion_lock_probe.sql', 'Temporary service-only Staging RPC for real concurrent ownership-lock certification; explicit teardown.'],
    ['supabase/blueprints/staging-deletion-lock-probe.ts', 'HMAC Staging-only disposable ownership race probe; removes its row and is retired afterward.'],
    ['tsconfig.json', 'Deno blueprints are checked by Deno rather than the Expo client compiler.'],
    ['.gitattributes', 'Pin the additive lifecycle migration to LF for exact deployment checksums.'],
    [
      "app/_layout.tsx",
      "Account deletion: lifecycle gate before protected UI."
    ],
    [
      "app/sign-in.tsx",
      "Account deletion: persistent privacy entry."
    ],
    [
      "src/features/account/AccountPanel.tsx",
      "Account deletion: optional privacy entry."
    ],
    [
      "src/platform/appleProvider.ts",
      "IOS-D01 nonce repair and server credential capture."
    ],
    [
      "src/state/appStore.ts",
      "Account deletion: canonical mutation restriction."
    ],
    ["tests/migrationChain.test.mjs", "Register lifecycle control tables as service-only operational data; database tests verify denied client access."],
    ["tests/platformParity/persistentRestore.test.mjs", "Isolate lifecycle platform composition in existing Restore Purchases screen tests."],
    ["tests/platformParity/support/restoreRoute.mjs", "Refuse any deletion operation in the Restore Purchases test fixture."],
    [
      "supabase/config.toml",
      "Account deletion endpoint auth boundaries."
    ],
    [
      "supabase/functions/_shared/crypto.ts",
      "BufferSource typing for cryptographic helpers."
    ],
    [
      "supabase/functions/_shared/supabaseAdmin.ts",
      "Pending account restriction at privileged service boundary."
    ],
    [
      "supabase/functions/calendar-oauth/index.ts",
      "Pending account OAuth callback guard."
    ],
    [
      "supabase/tests/migration-chain.mjs",
      "Register additive lifecycle migration."
    ],
    [
      "tests/ios/appleNonce.test.mjs",
      "Nonce repair regression."
    ],
    [
      "tests/support/googleAuth/expo-apple-authentication.mjs",
      "Nonce provider fixture."
    ],
    [
      "tests/support/googleAuth/expo-crypto.mjs",
      "Nonce crypto fixture."
    ],
    [
      "tests/support/googleAuth/register.mjs",
      "Nonce fixture loader."
    ],
    [
      "tests/localNotificationArchitecture.test.mjs",
      "Review lifecycle transactional email endpoints without granting push paths."
    ],
    [
      "tests/meals/boundary.test.mjs",
      "Expected provenance follows corrected post-password lane and lifecycle lane."
    ],
    [
      "scripts-dev/meals-boundary-scan.cjs",
      "Register lifecycle and repair existing provenance overclaims."
    ]
  ]
},
  {
    id: 'HK-PREMIUM-FINAL-CONFIG (sandbox preflight and Staging-only operator controls)',
    // This independent lane is stacked on the certified Premium-only branch.
    // No new household data, synchronised kind, or change to Meals.
    branch: null,
    owned: [
      /^scripts-dev\/premium-final-config(?:\.mjs|\/)/,
      /^tests\/premiumFinalConfig\//,
      // Guard SQL stays inside the existing Premium backend owner namespace.
      /^docs\/premium\/PREMIUM_FINAL_CONFIG_(?:RUNBOOK|EVIDENCE_20261014)\.md$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['.github/workflows/v2-integration-validation.yml', 'Premium final-config certification: include the new exact-SHA source-only branch without weakening workflow checks'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Premium final-config: register owned tooling, tests and human documents; Staging SQL remains in existing Premium backend namespace, not Production migration chain'],
    ],
  },
  {
    id: 'HK-PREMIUM-HOME (Premium status, tools, purchase and manage inside Your Account)',
    // A client-only surface over the existing server-confirmed Premium state. No new household data, synchronised kind, schema or Meals change.
    branch: null,
    owned: [
      /^src\/features\/premium\//,
      /^tests\/premiumHome\//,
      /^src\/monetization\/(?:accountNavigation|subscriptionManagement)\.ts$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/features/account/AccountPanel.tsx', 'Premium home: a Premium section slot that MOVES the one Restore control beneath it; never a second control'],
      ['app/sign-in.tsx', 'Premium home: mount the Premium section in Your Account; the single RestorePurchasesControl stays here'],
      ['src/monetization/PremiumStateProvider.tsx', 'Premium home: a read-only optional accessor so the Account screen renders without the provider'],
      ['src/monetization/premiumCopy.ts', 'Premium home: a feature notice says where to restore (Your Account) instead of mislabeling the paywall as a restore'],
      ['src/features/daily-load/premium/PremiumDailyLoadSection.tsx', 'Premium home: its restore affordance navigates to the single Account control instead of opening the paywall'],
      ['src/features/momentum/premium/PremiumMomentumSection.tsx', 'Premium home: its restore affordance navigates to the single Account control instead of opening the paywall'],
      ['tests/premiumFeedback.test.mjs', 'Premium home: the Premium-state consumer allow-list names the purchase surface that opens the store paywall and gates nothing'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Premium home: register the lane'],
    ],
  },
  {
    id: 'HK-P0-AUTH-RECOVERY (every account operation ends; Welcome tree sign-in recovery)',
    // Client-only reliability work on the existing account path. No household data, synchronised kind, schema or Meals change.
    branch: null,
    owned: [
      /^src\/domain\/account\/deadline\.ts$/,
      /^src\/platform\/(?:timeoutFetch|authDiagnostics)\.ts$/,
      /^tests\/authBoundedOperations\.test\.mjs$/,
      /^tests\/onboardingLayout\.test\.mjs$/,
      /^tests\/premiumSequencing\.test\.mjs$/,
      /^src\/monetization\/purchaseReadiness\.ts$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/domain/account/accountRuntime.ts', 'P0 auth recovery: bounded activation, SecureStore, RPC, provider and email stages; stale answers cannot rebind; same claim key replays after a timeout'],
      ['src/platform/googleIdentityOAuth.ts', 'P0 auth recovery: the authorize and code-exchange network steps end'],
      ['src/platform/supabaseCloud.ts', 'P0 auth recovery: every Supabase request carries a timeout so a dead socket rejects instead of pending'],
      ['src/store/AccountProvider.tsx', 'P0 auth recovery: restore fallback so launch can never sit on the settling screen'],
      ['src/store/accountRuntimeInstance.ts', 'P0 auth recovery: stage-timing diagnostics sink (durations and stage names only)'],
      ['src/features/consent/ConsentFlow.tsx', 'P0 auth recovery: the consent save is bounded like the consent read'],
      ['src/design/components/Screen.tsx', 'Welcome Tree layout: explicit bottom clearance always adds the system inset; tab-bar clearance stays the default'],
      ['src/features/onboarding/OnboardingScaffold.tsx', 'Welcome Tree layout: Continue follows its content instead of the viewport bottom'],
      ['app/onboarding/plus.tsx', 'Welcome Tree layout: no tab-bar clearance on the final onboarding step'],
      ['app/onboarding/profile.tsx', 'Welcome Tree layout: no tab-bar clearance on the operating profile'],
      ['scripts-dev/meals-boundary-scan.cjs', 'P0 auth recovery: register the lane'],
      ['.github/workflows/v2-integration-validation.yml', 'P0 auth recovery: run the same gate on the repair branch exact pushed SHA'],
    ],
  },
  {
    id: 'HK-PREMIUM-PRODUCTION-READINESS (actor and commercial checkout separated)',
    // An explicitly owned integration repair, without modifying Meals data or household sync.
    branch: null,
    owned: [
      /^tests\/premiumLaunchState\.test\.mjs$/,
      /^tests\/premiumCheckoutSwitch\.test\.mjs$/,
      /^\.github\/workflows\/v2-internal-production-apk\.yml$/,
      /^supabase\/migrations\/20261016012000_premium_purchase_readiness\.sql$/,
      /^supabase\/migrations\/20261016013000_premium_checkout_independent_activation\.sql$/,
    ],
    migrations: [
      'supabase/migrations/20261016012000_premium_purchase_readiness.sql',
      'supabase/migrations/20261016013000_premium_checkout_independent_activation.sql',
    ],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['supabase/tests/migration-chain.mjs', 'Premium production readiness: register both independent additive migrations in the canonical ordered chain'],
      ['tests/migrationChain.test.mjs', 'Premium production readiness: pin migration owner, identity and deterministic chain ordering'],
      ['.gitattributes', 'Premium production readiness: pin both governed additive migrations to LF'],
      ['tests/premiumDomain/dailyLoadUi.test.mjs', 'Premium purchase test: explicitly simulate an eligible server response after introducing fail-closed native checkout'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Premium production readiness: register the new migration and test evidence without weakening Meals checks'],
    ],
  },
  // BEGIN HK-FE-UI-02 LANE (generated by scripts-dev/ui02-register-lane.mjs)
  {
    id: 'HK-FE-UI-02 (Dusty Mauve + Luxury Black design system, adaptive appearance DM)',
    // Presentation-only design migration. No schema, sync kind, auth, RevenueCat or consent change; the only storage is the device-local appearance preference key (HK-FE-UI-02-DM), outside the household/sync persistence schema.
    branch: null,
    owned: [
      /^assets\/splash-brand-tile\.png$/,
      /^docs\/design-system\/HK-FE-UI-02-DM-adaptive-appearance\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-DM-final-report\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-DM-impact-inventory\.generated\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-asset-register\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-final-report\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-impact-inventory\.generated\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-impact-inventory\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-phase1-report\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-phase2-report\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-phase3-report\.md$/,
      /^docs\/design-system\/HK-FE-UI-02-spec\.md$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/01-welcome-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/01-welcome-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/01-welcome-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/02-premium-intro-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/02-premium-intro-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/02-premium-intro-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/03-signin-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/03-signin-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/03-signin-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/04-consent-legal-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/04-consent-legal-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/04-consent-legal-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/05-consent-issue-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/05-consent-issue-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/05-consent-issue-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/06-consent-permissions-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/06-consent-permissions-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/06-consent-permissions-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/07-audit-goals-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/07-audit-goals-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/07-audit-goals-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/08-today-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/08-today-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/08-today-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/09-life-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/09-life-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/09-life-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/10-calendar-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/10-calendar-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/10-calendar-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/11-systems-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/11-systems-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/11-systems-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/12-talk-it-out-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/12-talk-it-out-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/12-talk-it-out-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/13-profile-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/13-profile-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/13-profile-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/14-appearance-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/14-appearance-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/14-appearance-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/15-premium-home-active-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/15-premium-home-active-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/15-premium-home-active-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/16-premium-home-free-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/16-premium-home-free-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/16-premium-home-free-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/17-daily-load-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/17-daily-load-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/17-daily-load-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/18-momentum-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/18-momentum-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/18-momentum-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/19-components-states-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/19-components-states-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/19-components-states-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/20-ai-language-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/20-ai-language-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/20-ai-language-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/MANIFEST\.md$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c01-welcome-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c01-welcome-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c01-welcome-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c02-today-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c02-today-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c02-today-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c03-appearance-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c03-appearance-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c03-appearance-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c04-premium-home-active-dark\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c04-premium-home-active-light\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02-dm\/compact\/c04-premium-home-active-side-by-side\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/MANIFEST\.md$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/01-tokens\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/02-welcome\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/03-premium-intro\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/04-account-selection-ios\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/05-account-selection-android\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/06-signup\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/07-signin\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/08-invalid-credentials\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/09-connection-error\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/10-provider-unavailable\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/11-confirm-email\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/12-forgot-password\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/13-otp\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/14-provider-pending-disabled\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/15-session-restore-degraded\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/16-account-conflict\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/17-consent-legal\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/18-consent-legal-filled\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/19-consent-recovery-error\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/20-permissions\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/21-audit-goals\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/22-audit-strengths\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/23-audit-struggles\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/24-audit-talk-it-out\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/25-components\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/26-ai-language\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/27-assets\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/28-compact-320dp-welcome\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/29-compact-320dp-signup\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/android-emulator-expo-go\/30-compact-320dp-premium-intro\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-01-today\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-02-life\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-03-calendar\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-04-systems\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-05-talk-it-out\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-06-life-operating-profile\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-07-kids\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-08-money\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-09-meals\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-10-home\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-11-work\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-12-people\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-13-rebuild\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-14-needs-me\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-15-welcome-sage\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-16-premium-intro-sage\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-17-assets-sage\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase2\/p2-18-components\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-01-premium-home-active\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-02-premium-home-free\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-03-premium-home-pending\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-04-daily-load-usable\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-05-daily-load-upgrade\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-06-momentum-usable\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-07-momentum-upgrade\.png$/,
      /^docs\/design-system\/evidence\/hk-fe-ui-02\/phase3\/p3-08-today-core\.png$/,
      /^scripts-dev\/ui02-contrast-audit\.mjs$/,
      /^scripts-dev\/ui02-evidence\/README\.md$/,
      /^scripts-dev\/ui02-evidence\/capture-all\.sh$/,
      /^scripts-dev\/ui02-evidence\/capture\.sh$/,
      /^scripts-dev\/ui02-evidence\/core\/core-entry\.js$/,
      /^scripts-dev\/ui02-evidence\/core\/metro\.config\.js$/,
      /^scripts-dev\/ui02-evidence\/core\/stubs\/expo-notifications\.js$/,
      /^scripts-dev\/ui02-evidence\/core\/stubs\/expo-router\.js$/,
      /^scripts-dev\/ui02-evidence\/evidence-entry\.js$/,
      /^scripts-dev\/ui02-impact-inventory\.mjs$/,
      /^scripts-dev\/ui02-register-lane\.mjs$/,
      /^scripts-dev\/ui02dm-impact-inventory\.mjs$/,
      /^scripts-dev\/ui02dm-light-baseline\.mjs$/,
      /^scripts-dev\/ui02dm-make-splash-tile\.mjs$/,
      /^scripts-dev\/ui02dm-migrate-theme\.mjs$/,
      /^scripts-dev\/ui02dm-presentation-only-audit\.mjs$/,
      /^scripts-dev\/ui02dm-side-by-side\.mjs$/,
      /^scripts-dev\/ui02dm-stale-theme-scan\.mjs$/,
      /^src\/design\/components\/Badges\.tsx$/,
      /^src\/design\/components\/Botanical\.tsx$/,
      /^src\/design\/theme\/SystemChrome\.tsx$/,
      /^src\/design\/theme\/ThemeProvider\.tsx$/,
      /^src\/design\/theme\/appearance\.ts$/,
      /^src\/design\/theme\/createThemedStyles\.ts$/,
      /^src\/design\/theme\/index\.ts$/,
      /^src\/design\/theme\/palettes\.ts$/,
      /^src\/dev\/Ui02Evidence\.tsx$/,
      /^src\/dev\/Ui02PremiumEvidence\.tsx$/,
      /^src\/features\/account\/AppearanceSection\.tsx$/,
      /^src\/features\/consent\/ConsentViews\.tsx$/,
      /^src\/features\/welcome\/HeaderBadge\.tsx$/,
      /^src\/platform\/appearanceStorage\.ts$/,
      /^tests\/design-system\/appearance\.test\.mjs$/,
      /^tests\/design-system\/appearanceSection\.test\.mjs$/,
      /^tests\/design-system\/botanicalBoundary\.test\.mjs$/,
      /^tests\/design-system\/components\/decoration\.test\.mjs$/,
      /^tests\/design-system\/contrastAudit\.test\.mjs$/,
      /^tests\/design-system\/contrastDark\.test\.mjs$/,
      /^tests\/design-system\/contrastPairs\.mjs$/,
      /^tests\/design-system\/darkSemantics\.test\.mjs$/,
      /^tests\/design-system\/fixtures\/legal-copy-lock\.json$/,
      /^tests\/design-system\/fixtures\/light-baseline\.json$/,
      /^tests\/design-system\/legalCopyLock\.test\.mjs$/,
      /^tests\/design-system\/lightRegression\.test\.mjs$/,
      /^tests\/design-system\/themeBoundary\.test\.mjs$/,
      /^tests\/support\/contrast-preload\.mjs$/,
      /^tests\/support\/contrastAudit\.ts$/,
      /^tests\/support\/lightSnapshot\.tsx$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ["app.json", "HK-FE-UI-02 presentation-only: presentation support"],
      ["app/(app)/_layout.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/(app)/ai.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/(app)/life/_layout.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/(app)/life/index.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/(app)/systems/_layout.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/(app)/systems/index.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/_layout.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/account-conflict.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/dev-tools.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/gallery.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/onboarding/plus.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/onboarding/profile.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/onboarding/talk-it-out.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["app/talk-it-out.tsx", "HK-FE-UI-02 presentation-only: route presentation"],
      ["docs/design-system/ai-traceability.md", "HK-FE-UI-02 presentation-only: design documentation and supersession note"],
      ["docs/design-system/contrast-matrix.md", "HK-FE-UI-02 presentation-only: design documentation and supersession note"],
      ["docs/design-system/owner-decisions.md", "HK-FE-UI-02 presentation-only: design documentation and supersession note"],
      ["package-lock.json", "HK-FE-UI-02 presentation-only: presentation support"],
      ["package.json", "HK-FE-UI-02 presentation-only: presentation support"],
      ["scripts-dev/gen-contrast-matrix.mjs", "HK-FE-UI-02 presentation-only: design tooling"],
      ["src/design/components/AppText.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/Button.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/Card.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/ChipToggle.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/Divider.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/HubHeader.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/Screen.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/SegmentBar.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/Sheet.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/StatusList.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/TabIcon.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/Tag.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/TextField.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/index.ts", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/intelligence.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/components/systemStates.tsx", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/design/tokens.ts", "HK-FE-UI-02 presentation-only: design-system token values or shared presentation primitive"],
      ["src/features/account/AccountPanel.tsx", "HK-FE-UI-02 presentation-only: account feature presentation"],
      ["src/features/account/DeleteAccountPanel.tsx", "HK-FE-UI-02 presentation-only: account feature presentation"],
      ["src/features/account/RestorePurchasesControl.tsx", "HK-FE-UI-02 presentation-only: account feature presentation"],
      ["src/features/calendar/EventForm.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/calendar/GoogleCalendarPanel.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/calendar/ui/AgendaList.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/calendar/ui/DayInsights.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/calendar/ui/Disclosure.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/calendar/ui/NotScheduled.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/calendar/ui/WeekOverview.tsx", "HK-FE-UI-02 presentation-only: calendar feature presentation"],
      ["src/features/consent/ConsentFlow.tsx", "HK-FE-UI-02 presentation-only: consent feature presentation"],
      ["src/features/coparent/ui/FollowUpDetailView.tsx", "HK-FE-UI-02 presentation-only: coparent feature presentation"],
      ["src/features/coparent/ui/HubView.tsx", "HK-FE-UI-02 presentation-only: coparent feature presentation"],
      ["src/features/coparent/ui/TransitionDetailView.tsx", "HK-FE-UI-02 presentation-only: coparent feature presentation"],
      ["src/features/coparent/ui/TransitionRow.tsx", "HK-FE-UI-02 presentation-only: coparent feature presentation"],
      ["src/features/coparent/ui/parts.tsx", "HK-FE-UI-02 presentation-only: coparent feature presentation"],
      ["src/features/daily-load/DailyLoadCard.tsx", "HK-FE-UI-02 presentation-only: daily-load feature presentation"],
      ["src/features/daily-load/LoadMeter.tsx", "HK-FE-UI-02 presentation-only: daily-load feature presentation"],
      ["src/features/daily-load/premium/PremiumDailyLoadSection.tsx", "HK-FE-UI-02 presentation-only: daily-load feature presentation"],
      ["src/features/home/HomeTaskEditor.tsx", "HK-FE-UI-02 presentation-only: home feature presentation"],
      ["src/features/home/HomeVisitEditor.tsx", "HK-FE-UI-02 presentation-only: home feature presentation"],
      ["src/features/home/ui/HomeItemDetailView.tsx", "HK-FE-UI-02 presentation-only: home feature presentation"],
      ["src/features/home/ui/HomeItemRow.tsx", "HK-FE-UI-02 presentation-only: home feature presentation"],
      ["src/features/home/ui/HomeScreenView.tsx", "HK-FE-UI-02 presentation-only: home feature presentation"],
      ["src/features/home/ui/HomeSectionBlock.tsx", "HK-FE-UI-02 presentation-only: home feature presentation"],
      ["src/features/kids/containers.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/AddChildView.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/ChildDetailView.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/Disclosure.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/FallbackPlanSection.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/ItemEditorView.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/ItemRow.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/KidsHubView.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/kids/views/ResponsibilityPanel.tsx", "HK-FE-UI-02 presentation-only: kids feature presentation"],
      ["src/features/life/CategoryTaskList.tsx", "HK-FE-UI-02 presentation-only: life feature presentation"],
      ["src/features/life/NeedsMeList.tsx", "HK-FE-UI-02 presentation-only: life feature presentation"],
      ["src/features/life/NeedsMeQuickAdd.tsx", "HK-FE-UI-02 presentation-only: life feature presentation"],
      ["src/features/life/OtherTasksList.tsx", "HK-FE-UI-02 presentation-only: life feature presentation"],
      ["src/features/lifeAdmin/LifeAdminBody.tsx", "HK-FE-UI-02 presentation-only: lifeAdmin feature presentation"],
      ["src/features/lifeAdmin/OcrReviewScreen.tsx", "HK-FE-UI-02 presentation-only: lifeAdmin feature presentation"],
      ["src/features/lifeAdmin/RecordDetailSheet.tsx", "HK-FE-UI-02 presentation-only: lifeAdmin feature presentation"],
      ["src/features/lifeAdmin/RecordSheet.tsx", "HK-FE-UI-02 presentation-only: lifeAdmin feature presentation"],
      ["src/features/lifeAdmin/RecordTaskSheet.tsx", "HK-FE-UI-02 presentation-only: lifeAdmin feature presentation"],
      ["src/features/lifeAdmin/ScanEntryPoint.tsx", "HK-FE-UI-02 presentation-only: lifeAdmin feature presentation"],
      ["src/features/meals/MealSheet.tsx", "HK-FE-UI-02 presentation-only: meals feature presentation"],
      ["src/features/meals/MealTaskSheet.tsx", "HK-FE-UI-02 presentation-only: meals feature presentation"],
      ["src/features/meals/MealsBody.tsx", "HK-FE-UI-02 presentation-only: meals feature presentation"],
      ["src/features/momentum/premium/PremiumMomentumSection.tsx", "HK-FE-UI-02 presentation-only: momentum feature presentation"],
      ["src/features/money/MoneyBody.tsx", "HK-FE-UI-02 presentation-only: money feature presentation"],
      ["src/features/onboarding/OnboardingScaffold.tsx", "HK-FE-UI-02 presentation-only: onboarding feature presentation"],
      ["src/features/one-move/OneMoveCard.tsx", "HK-FE-UI-02 presentation-only: one-move feature presentation"],
      ["src/features/people/ui/FollowUpFormView.tsx", "HK-FE-UI-02 presentation-only: people feature presentation"],
      ["src/features/people/ui/PeopleHomeView.tsx", "HK-FE-UI-02 presentation-only: people feature presentation"],
      ["src/features/people/ui/PersonDetailView.tsx", "HK-FE-UI-02 presentation-only: people feature presentation"],
      ["src/features/premium/PremiumHome.tsx", "HK-FE-UI-02 presentation-only: premium feature presentation"],
      ["src/features/rebuild/FocusDetailBody.tsx", "HK-FE-UI-02 presentation-only: rebuild feature presentation"],
      ["src/features/rebuild/FocusEditorBody.tsx", "HK-FE-UI-02 presentation-only: rebuild feature presentation"],
      ["src/features/rebuild/RebuildHomeBody.tsx", "HK-FE-UI-02 presentation-only: rebuild feature presentation"],
      ["src/features/systems/editor/SystemEditor.tsx", "HK-FE-UI-02 presentation-only: systems feature presentation"],
      ["src/features/systems/ui/SystemCard.tsx", "HK-FE-UI-02 presentation-only: systems feature presentation"],
      ["src/features/systems/ui/SystemDetail.tsx", "HK-FE-UI-02 presentation-only: systems feature presentation"],
      ["src/features/systems/ui/SystemsHub.tsx", "HK-FE-UI-02 presentation-only: systems feature presentation"],
      ["src/features/talk-it-out/TalkItOutEntry.tsx", "HK-FE-UI-02 presentation-only: talk-it-out feature presentation"],
      ["src/features/talk-it-out/TalkItOutView.tsx", "HK-FE-UI-02 presentation-only: talk-it-out feature presentation"],
      ["src/features/talk-it-out/capture/CaptureCards.tsx", "HK-FE-UI-02 presentation-only: talk-it-out feature presentation"],
      ["src/features/talk-it-out/capture/LifeInboxView.tsx", "HK-FE-UI-02 presentation-only: talk-it-out feature presentation"],
      ["src/features/tasks/TaskForm.tsx", "HK-FE-UI-02 presentation-only: tasks feature presentation"],
      ["src/features/today/HandledLedger.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/NeedsMeChip.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/PersistenceNotice.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/SyncNotice.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TimelineList.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TodayAttention.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TodayDisclosure.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TodayHeader.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TodayList.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TodayMatters.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TodayStateNotice.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/TomorrowReminderCard.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/today/WeatherContextCard.tsx", "HK-FE-UI-02 presentation-only: today feature presentation"],
      ["src/features/welcome/ProviderButton.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/WelcomeAuthGalleryPreview.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/WelcomeAuthShell.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/AccountChoiceView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/EmailEntryView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/EmailPasswordView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/OtpEntryView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/PasswordRecoveryView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/PremiumIntroView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/StatePresentations.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/welcome/views/WelcomeView.tsx", "HK-FE-UI-02 presentation-only: welcome feature presentation"],
      ["src/features/work/CareerNext.tsx", "HK-FE-UI-02 presentation-only: work feature presentation"],
      ["src/features/work/OpportunityForm.tsx", "HK-FE-UI-02 presentation-only: work feature presentation"],
      ["src/features/work/WorkOverview.tsx", "HK-FE-UI-02 presentation-only: work feature presentation"],
      ["tests/design-system/components/intelligence.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/design-system/components/primitives.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/design-system/contrast.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/ios/nativeConfig.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/meals/boundary.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/onboardingLayout.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/premiumDomain/dailyLoadUi.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/premiumDomain/momentumUi.test.mjs", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["tests/support/rn-stub.tsx", "HK-FE-UI-02 presentation-only: test updated to the new palette or structure, never weakened"],
      ["scripts-dev/meals-boundary-scan.cjs", "HK-FE-UI-02: register the design lane without weakening any check"],
    ],
  },
  // END HK-FE-UI-02 LANE
  {
    id: 'HK-V2-UI02-RC-AI-CONVERGENCE (source-only reviewed integration)',
    // The UI02-DM branch is the exact parent. No migrations, persistence, meals, sync kinds or store activation.
    // This additive lane owns only its integration report; all shared changes have explicit safety/test/CI reasons.
    branch: null,
    owned: [
      /^docs\/integration\/V2_UI02_DM_RC_AI_CONVERGENCE_20261016\.md$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/monetization/revenueCatClient.ts', 'Reviewed RC identity safety: preserve native quarantine, verify actor epoch across bounded SDK reads and safely rebind only a current account after readable drift'],
      ['tests/platformParity/purchaseReadiness.test.mjs', 'RC integration regression: SDK drift, slow-read account switch and no native relogin on unreadable identity'],
      ['tests/platformParity/support/purchases.mjs', 'RC integration fixture: controlled held native identity read without replacing prior quarantine tests'],
      ['supabase/functions/herkeys-ai/index.ts', 'AI consent P1: unconditional server-side current affirmative consent before Gemini, no optional deployment flag'],
      ['tests/productionConsentBuildProfile.test.mjs', 'AI consent P1: prevent regression to conditional server consent and pin authorization ordering'],
      ['tests/consent.test.mjs', 'AI consent: update legacy optional-gate assertion to require unconditional server enforcement before provider request'],
      ['.github/workflows/v2-integration-validation.yml', 'Unified source exact-SHA test only: allowlist this integration branch; preserve full suite and no EAS build/deploy'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register this exact reviewed integration scope without altering Meals boundary checks, protected files or inherited lane claims'],
    ],
  },
  {
    id: 'HK-V2-SHARED-BACKEND-CONVERGENCE-20261017',
    branch: null,
    owned: [
      /^docs\/integration\/V2_SHARED_BACKEND_(?:LEDGER|REPORT|PROMOTION|AI_REPORTING)_20261017\.md$/,
      /^docs\/integration\/evidence\/(?:entry-functions|entry-full-suite|shared-backend-[a-z0-9-]+|fhhudicklmpofuzkxeqe-entry-(?:ai-parsed|rpcs|migrations)|npykvnxnehlsdlbumzwk-entry-(?:ai-parsed|rpcs|migrations))\.(?:json|txt)$/,
      /^tests\/(?:aiConsentHandler|aiClientAccountBoundary|talkItOutAccountFence|sharedBackendSqlAuthorization|releaseProvenanceRemote)\.test\.mjs$/,
      /^tests\/support\/talkItOutBoundary\.mjs$/,
      /^scripts-dev\/shared-backend-negative-probes\.mjs$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/store/TalkItOutContext.tsx', 'P1 reproduced late AI completion: invalidate on unmount/ownership change and fence result or retry to its originating account and household; Free fallback retained'],
      ['src/platform/herKeysAiClient.ts', 'P1 reproduced cross-account JWT substitution during consent lookup: require the originating account, pin its JWT, bound the receipt query, and honour owner cancellation; server remains consent authority'],
      ['tests/talkItOutAi.test.mjs', 'Supply the required authenticated owner and session in existing client fixtures; preserve original response, error, privacy and server enforcement assertions'],
      ['scripts/verify-release-identity.mjs', 'P2 release provenance: verify live exact remote SHA and Production configuration for --release; exact branch allowlist unchanged'],
      ['tests/releaseIdentity.test.mjs', 'Use full SHA and live remote proof in positive provenance fixture; preserve every negative identity and source check'],
      ['.github/workflows/v2-integration-validation.yml', 'Exact repair branch validation only with every existing gate, no deployments or native builds'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only assigned shared backend repairs and evidence, no Meals capability, schema or ownership changes'],
    ],
  },
  {
    id: 'HK-V2-AI-REPORTING-20261017 (metadata-only, separate source)',
    branch: null,
    owned: [
      /^src\/platform\/aiResponseReporting\.ts$/,
      /^src\/features\/ai-safety\/AiReportPanel\.tsx$/,
      /^tests\/aiResponseReporting\.test\.mjs$/,
      /^supabase\/migrations\/20261017180000_ai_response_reporting\.sql$/,
      /^docs\/integration\/V2_AI_REPORTING_CONVERGENCE_20261017\.md$/,
    ],
    migrations: ['supabase/migrations/20261017180000_ai_response_reporting.sql'],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/store/accountRuntimeInstance.ts', 'Compose the metadata-only safety report client on the existing authenticated Supabase session'],
      ['supabase/tests/migration-chain.mjs', 'Register the exact additive AI-reporting migration without modifying historical migrations'],
      ['tests/migrationChain.test.mjs', 'Pin the AI-reporting migration to the authoritative append-only chain'],
      ['src/features/talk-it-out/TalkItOutView.tsx', 'Actual accessible Report response action: user-chosen reason and metadata only, no message text'],
      ['.github/workflows/v2-integration-validation.yml', 'Allow exact branch in validation-only CI, no deployment/build'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register exact AI reporting migration and source files without changing existing safety ownership'],
    ],
  },
  {
    id: 'HK-V2-SHARED-PRODUCTION-CLOSEOUT-20261017 (restricted reporting review and certification)',
    branch: null,
    owned: [
      /^scripts-dev\/ai-report-review\.mjs$/,
      /^scripts-dev\/shared-production-certification\.mjs$/,
      /^tests\/(?:aiReportingRuntime|aiReportReviewDatabase|aiReportReviewOperator|aiReportPanelRuntime)\.test\.mjs$/,
      /^tests\/support\/aiReportBoundary\.mjs$/,
      /^supabase\/migrations\/20261017221825_ai_report_review_workflow\.sql$/,
      /^docs\/integration\/V2_SHARED_PRODUCTION_CLOSEOUT_20261017\.md$/,
      /^docs\/integration\/evidence\/shared-production-[a-z0-9-]+\.(?:json|txt)$/,
    ],
    migrations: ['supabase/migrations/20261017221825_ai_report_review_workflow.sql'],
    schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/platform/aiResponseReporting.ts', 'Reproduced P2 false submission without receipt and hung transport: require a receipt UUID and bounded cancellable request; metadata-only payload unchanged'],
        ['supabase/functions/herkeys-ai/index.ts', 'Live Gemini P1 contract failure: constrain generated confidence to the already enforced safety contract and log only boolean validation diagnostics; consent and rejection rules unchanged'],
        ['tests/aiConsentHandler.test.mjs', 'Reproduce provider-generation confidence mismatch and verify invalid labels still fail closed without private content in diagnostics'],
      ['supabase/tests/migration-chain.mjs', 'Register only the new forward-only reviewer migration; historical migrations and deletion fixtures unchanged'],
      ['tests/migrationChain.test.mjs', 'Pin the new reviewed migration in the exact append-only chain without weakening governance assertions'],
      ['.gitattributes', 'Pin the new reviewer migration to LF'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only the assigned reporting review workflow and production certification evidence'],
    ],
  },
  {
    id: 'HK-V2-SHARED-DEFECT-CLOSEOUT-20261019 (account-scoped Premium transport and reporting races)',
    branch: null,
    owned: [
      /^src\/monetization\/premiumRequestOwner\.ts$/,
      /^tests\/premium\/transportAccountBoundary\.test\.mjs$/,
      /^docs\/integration\/HK_V2_(?:SHARED_REPAIR_CLOSEOUT|SHARED_DEFECT_LEDGER|REMAINING_HANDOFF|INTEGRATION_MANIFEST)_20261019\.md$/,
      /^docs\/integration\/evidence\/shared-closeout-20261019\/[a-z0-9-]+\.(?:json|txt)$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/monetization/PremiumStateProvider.tsx', 'Capture the provider account lifetime in actual server and ledger transports; readiness and server entitlement guards remain unchanged'],
      ['src/monetization/premiumTypes.ts', 'Expose an optional account-scoped transport factory; no entitlement business-rule changes'],
      ['src/monetization/premiumServerClient.ts', 'Proven SDK JWT substitution: verify the originating session and pin Authorization on Premium RPC and Edge calls'],
      ['src/monetization/premiumLedgerClient.ts', 'Apply originating-session fence and pinned JWT to receipts; honor Momentum requested 200-row evidence window instead of silently clamping to 100'],
      ['src/features/momentum/premium/momentumFlow.ts', 'Refuse a saturated receipt window before computing or charging for partial attribution'],
      ['tests/premiumDomain/momentumFlow.test.mjs', 'Prove saturated receipt windows cannot publish partial counts or consume authorization'],
      ['src/features/ai-safety/AiReportPanel.tsx', 'Proven same-frame duplicate and pre-submission account-switch races: synchronous single-flight and originating binding fence'],
      ['tests/premiumHome/home.test.mjs', 'Repair missing positive readiness fixture and add fail-closed purchase negative controls without enabling checkout'],
      ['tests/premium/clientProvider.test.mjs', 'Verify real provider forwards the originating lifetime and invalidates old server/ledger owners'],
      ['tests/premiumCheckoutSwitch.test.mjs', 'Keep paid-readiness source assertions while checking the actor-pinned RPC helper and installed-SDK runtime regressions'],
      ['tests/aiReportPanelRuntime.test.mjs', 'Reproduce and protect duplicate submission, stale account, error retry and rate-limit feedback'],
      ['.github/workflows/v2-integration-validation.yml', 'Run existing mandatory validation on exact repair branch pushes; no deployment or native build'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only exact shared repair paths and dated evidence; all boundary assertions remain enforced'],
    ],
  },

  {
    id: 'HK-IOS-IPAD-V2-EAS-READINESS-20261113 (universal iOS device family and iPad-only readable column)',
    branch: null,
    owned: [
      /^src\/design\/readableColumn\.ts$/,
      /^tests\/ios\/ipadSupport\.test\.mjs$/,
      /^docs\/audits\/HK_IOS_IPAD_V2_EAS_READINESS_AUDIT_20261113\.md$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['app.json', 'Owner-scoped universal iPhone + iPad release: ios.supportsTablet true only; identity, orientation (iPhone portrait) and every other key unchanged'],
      ['src/design/components/Screen.tsx', 'iPad only: the non-scrolling body takes the existing 680pt content cap; iPhone and Android style arrays unchanged'],
      ['src/design/components/Sheet.tsx', 'iPad only: the sheet card takes the existing 680pt content cap; iPhone and Android unchanged'],
      ['app/(app)/ai.tsx', 'iPad only: Talk It Out conversation frame takes the readable column; iPhone and Android unchanged'],
      ['app/talk-it-out.tsx', 'iPad only: Talk It Out modal frame takes the readable column; iPhone and Android unchanged'],
      ['tests/ios/nativeConfig.test.mjs', 'The resolved-config pin moves from iPhone-only to the universal device family the release now targets'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only this audit lane; all boundary assertions remain enforced'],
    ],
  },
  {
    id: 'Her Keys V2 store submission repair 2026-11-14',
    branch: null,
    owned: [],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['src/features/account/DeleteAccountPanel.tsx', 'Use the platform subscription management link during deletion'],
      ['docs/audits/HK_PLATFORM_PARITY_REGISTRY.json', 'Register the store destination used by the account deletion panel'],
      ['docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md', 'Record the deletion screen store-link behavior and its verification'],
      ['tests/premiumHome/subscriptionManagement.test.mjs', 'Verify the platform destinations and deletion action'],
      ['src/features/calendar/useGoogleCalendarBridge.ts', 'Discard pending OAuth start results after an account switch'],
      ['tests/claude.v2act.calendarConnection.test.mjs', 'Cover an account switch while the start request is pending'],
      ['tests/calendarPerformance.test.mjs', 'Measure synchronous projection with batched thread CPU time'],
      ['.github/workflows/v2-integration-validation.yml', 'Run source validation against the pushed repair SHA'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Record the exact store submission repair paths'],
    ],
  },
  {
    id: 'HK-IOS-IPA-AUDIT-20261117 PRIV-01 (iOS privacy manifest restores the ExpoFileSystem required-reason declarations)',
    branch: null,
    owned: [/^tests\/ios\/privacyManifest\.test\.mjs$/],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['app.json', 'iOS only: ios.privacyManifests restores the DiskSpace and FileTimestamp reasons the precompiled ExpoFileSystem framework dropped from the IPA; Android and every other key unchanged'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only this iOS privacy-manifest lane; all boundary assertions remain enforced'],
    ],
  },
  {
    id: 'HK-BUILD-05 iPad + iPhone Duo adaptive layout (presentation only, iOS-first)',
    branch: null,
    owned: [
      /^src\/design\/adaptive\/[A-Za-z]+\.tsx?$/,
      /^tests\/build5\/[A-Za-z]+\.test\.mjs$/,
      /^docs\/build5\/BUILD5_[A-Z0-9_]+\.md$/,
      // QA screenshots only (emulator captures named in BUILD5_CONTINUATION_*.md); never code, schema or config.
      /^docs\/build5\/evidence\/android-\d{8}\/[a-z0-9-]+\.png$/,
    ],
    migrations: [], schemas: [], rootCollections: [], syncKinds: [],
    shared: [
      ['app/(app)/ai.tsx', 'Readable column follows the window (bodyColumnMaxWidth) instead of Platform.isPad'],
      ['app/talk-it-out.tsx', 'Readable column follows the window (bodyColumnMaxWidth) instead of Platform.isPad'],
      ['src/design/readableColumn.ts', 'Replace the isPad predicate with readableColumnFor(layout); the column style itself is unchanged'],
      ['src/design/components/Screen.tsx', 'Window-based column, tab-chrome clearance from the layout (68pt with a tab bar, 0 with a sidebar) and an opt-in workspace width'],
      ['src/design/components/Sheet.tsx', 'Window-based column; expanded windows present the same sheet as a centered dialog card'],
      ['tests/support/rn-stub.tsx', 'Test-controlled safe-area insets (defaults unchanged at zero) so asymmetric insets can be tested'],
      ['tests/ios/ipadSupport.test.mjs', 'IOS-FIX-002 contract moves from the isPad predicate to the window-based readable column'],
      ['tests/onboardingLayout.test.mjs', 'The default clearance expression now names the tab-bar chrome constant (still 68pt with a tab bar)'],
      ['src/features/consent/ConsentFlow.tsx', 'The consent stages (outside Screen) take the readable column on wider-than-compact iOS windows; gate logic, copy and receipts unchanged'],
      ['docs/audits/HK_PLATFORM_PARITY_REGISTRY.json', 'Register PC-B5-01 / EX-B5-01: Android keeps the compact presentation (Build 5 is iOS-first)'],
      ['docs/audits/HK_IOS_ANDROID_PLATFORM_PARITY.md', 'Record PC-B5-01 in the parity report the registry guard reads'],
      ['app/(app)/_layout.tsx', 'Same Tabs navigator and the same five literal destinations; screen options come from the adaptive builder (bottom bar unchanged, leading sidebar on expanded iOS windows)'],
      ['app/(app)/today.tsx', 'Opt the Today scroll content into the two-pane workspace width; content unchanged'],
      ['app/(app)/life/index.tsx', 'Life hub rows unchanged; household list and Just for you become primary and secondary panes of AdaptiveSplit'],
      ['app/(app)/systems/index.tsx', 'Systems hub and Premium card unchanged; the card becomes the secondary pane of AdaptiveSplit'],
      ['src/features/today/TodayBriefing.tsx', 'Same composition and order; wrapped in AdaptiveSplit (lead / briefing / tomorrow, momentum, Talk It Out)'],
      ['src/features/calendar/CalendarScreen.tsx', 'Same presentation state and handlers; wrapped in AdaptiveSplit, plus the selected week as context in the two-pane layout only'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only this Build 5 presentation lane; all boundary assertions remain enforced'],
    ],
  },
  {
    id: 'HK-LIFE-INTELLIGENCE-01 Phase I proof of concept (projection + deterministic reasoning + validated model contract; not wired to any screen)',
    branch: null,
    owned: [
      /^src\/domain\/intelligence\/[A-Za-z]+\.ts$/,
      // Phase II WP2: the one place Daily Load reads the household's capacity profile and meal work.
      /^src\/domain\/dailyLoadContext\.ts$/,
      /^tests\/life-intelligence\/[A-Za-z0-9]+(?:\.test)?\.mjs$/,
      /^tests\/life-intelligence\/README\.md$/,
      /^docs\/life-intelligence\/[A-Z0-9_]+\.md$/,
      // Phase II WP3 (OD-LI-01): the server-side contract/handler and an experimental, NOT DEPLOYED Edge Function.
      /^supabase\/functions\/_shared\/lifeIntelligence\/[A-Za-z]+\.ts$/,
      /^supabase\/functions\/herkeys-life-reasoning\/index\.ts$/,
      // Phase II WP5 (OD-LI-05): the shared, deterministic presentation layer and its off-by-default flag.
      /^src\/features\/life-intelligence\/(?:model\/)?[A-Za-z]+\.tsx?$/,
      /^src\/config\/lifeIntelligence\.ts$/,
      /^docs\/life-intelligence\/evidence\/eval-(?:results\.json|table\.md|heldout-(?:mock|live)\.json|heldout-table\.md|phase3-[a-z0-9-]+\.json)$/,
      // Phase III WP9: the two local-only migrations' real-database suite, populated-upgrade check and fingerprint.
      /^supabase\/migrations\/2026121009[01]000_li03_(?:capacity_meal_effort|pattern_ledger)\.sql$/,
      /^supabase\/tests\/84-li03-capacity-pattern\.sql$/,
      /^supabase\/tests\/li03-upgrade\.mjs$/,
      /^supabase\/tools\/li03-fingerprint\.mjs$/,
      /^supabase\/tools\/baselines\/li03-local-fingerprint\.json$/,
      /^docs\/life-intelligence\/evidence\/phase3-wp[0-9]+-[a-z0-9-]+\.json$/,
    ],
    // Phase III WP9: two additive migrations authorized for the LOCAL database only (management, Phase III).
    migrations: ['supabase/migrations/20261210090000_li03_capacity_meal_effort.sql', 'supabase/migrations/20261210091000_li03_pattern_ledger.sql'],
    // Phase III WP9 Migration A: the three MealPlanEntry fields it adds, by name (check B stays exact).
    mealFields: ['cleanupMinutes', 'effortSource', 'prepTaskId'],
    // A TRANSIENT validator for a model's answer: parsed and discarded, never persisted, synced or added to AppState.
    schemas: ['ProviderAnswerSchema'],
    rootCollections: [], syncKinds: [],
    shared: [
      ['package.json', 'HK-LIFE-INTELLIGENCE-01: add the offline eval:life-intelligence script only; no dependency or version changes'],
      ['scripts-dev/meals-boundary-scan.cjs', 'Register only this Life Intelligence lane; all boundary assertions remain enforced'],
      // Phase II WP2 (OD-LI-02): the capacity profile becomes an optional input to the ONE Daily Load reasoning. Defaults are the
      // product constants, so a household with no profile gets identical verdicts (tests/life-intelligence/wp2DataFoundation.test.mjs).
      ['src/domain/dailyLoadIssues.ts', 'WP2: optional DailyLoadOptions (her window, her buffer, meal work she entered, read-only busy time); one shared capacityArithmetic'],
      ['src/features/daily-load/computeDailyLoad.ts', 'WP2: rankMoveCandidates and shortfallReason take her buffer; copy never calls her own setting a default'],
      ['src/domain/loadThresholds.ts', 'WP2: loadTierForBufferWith keeps the 23-of-45 ratio against her buffer; identical at the default'],
      ['src/domain/dailyLoadDecisions.ts', 'WP2: the approval boundary reads the same personalised verdict Today shows'],
      ['src/domain/loadTier.ts', 'WP2: the shared day tier uses the household options'],
      ['src/domain/tomorrowPreview.ts', 'WP2: tomorrow preview uses the household options'],
      ['src/domain/premium/dailyLoadReview.ts', 'WP2: Premium review uses the shared capacity arithmetic instead of its own copy'],
      ['src/features/today/model/todayView.ts', 'WP2: Today uses the household options'],
      ['src/features/today/model/upcoming.ts', 'WP2: the upcoming item uses the household options'],
      ['src/store/ScheduleContext.tsx', 'WP2: the schedule card uses the household options'],
      ['src/features/calendar/model/capacity.ts', 'WP2: assessFoundation passes the household options through'],
      ['src/features/calendar/model/projectCalendar.ts', 'WP2: Calendar classification, open windows and narrow transitions use her window and buffer'],
      ['src/features/calendar/model/timeFrame.ts', 'WP2: capacityWindowIn accepts her window; defaults unchanged'],
      ['tests/calendarValidation.test.mjs', 'WP2: Calendar guard allow-lists gain the read-only foundation names loadTierForBufferWith, DailyLoadOptions and capacityWindowFor, each with its reason; no other assertion changed'],
      ['supabase/config.toml', 'WP3: register the experimental herkeys-life-reasoning function with verify_jwt = true; not deployed'],
      ['supabase/functions/.env.example', 'WP3: document the experimental, evaluation-only Life Intelligence variables with empty values'],
      ['src/domain/recommendationActions.ts', 'WP6 (OD-LI-06): approveCapacityDropTask, the same drop record/observation/archive eligible while capacity pressure exists under another primary issue; approveDropTask unchanged. Phase III WP10: the boundary itself refuses child, shared, delegated, fixed, high/critical and other-household tasks (capacityDropRefusal), and undoCapacityDropTask reverses a drop of today only while the task is exactly as the drop left it'],
      ['src/features/today/TodayBriefing.tsx', 'WP5: one experimental insights card after Today\'s own sections; renders nothing unless the demo-only flag is on. WP11: the experimental lab directly after it, under the same flag AND the fictional demo household'],
      ['src/features/talk-it-out/TalkItOutView.tsx', 'WP5: one experimental insights panel above the unchanged conversation; renders nothing unless the demo-only flag is on'],
      ['tests/localNotificationArchitecture.test.mjs', 'WP3: register the reviewed herkeys-life-reasoning function (no notification path) in the existing review list; no assertion changed'],
      // Phase III WP9 (Migration B): the pattern ledger lives on the EXISTING Pattern; Migration A on MealPlanEntry/CapacityProfile.
      ['src/domain/foundation/pattern.ts', 'WP9: five nullable ledger fields on the existing Pattern (minutes kept free, decision day, evidence, review flag)'],
      ['src/domain/patterns.ts', 'WP9: proposePattern writes the new Pattern fields as "not set"'],
      ['tests/meals/boundary.test.mjs', 'WP13: the exact MealPlanEntry field list names the three WP9 fields (documented allow-list expansion; still exact)'],
      ['src/domain/meals.ts', 'WP9: addMeal writes the three new MealPlanEntry fields as "not set". WP11: setMealEffort, her typed prep/cleanup minutes and a prep-task link under the database guard\'s own rule (open, same household, never owner-private)'],
      ['tests/foundationAcceptance.test.mjs', 'WP9: one meal literal gains the three nullable Migration A fields; no assertion changed'],
      ['tests/foundationAcceptance3.test.mjs', 'WP9: one meal literal gains the three nullable Migration A fields; no assertion changed'],
      ['tests/meals/mealPlanEntry.test.mjs', 'WP9: the meal builder gains the three nullable Migration A fields; no assertion changed'],
      ['tests/meals/sync.test.mjs', 'WP9: the meal push allow-list names the three Migration A columns (documented expansion) and asserts each is null for a meal that never set it'],
    ],
  },
];

/**
 * Files Feature 08 (Meals) itself must never change — no Meals reason ever touches these.
 * `src/domain/account/claim.ts` was moved out of this list to SHARED below: the Wave 2 integrated hostile audit
 * fixed a real, unrelated bug there (a mis-ranged control-character regex), which is exactly the kind of change
 * this list exists to catch if MEALS made it, but this one wasn't Meals — see the SHARED entry for the evidence.
 */
const PROTECTED = [
  /^src\/domain\/taskLists\.ts$/, /^tests\/build3Audit\.capture\.test\.mjs$/, /^src\/domain\/routeAccess\.ts$/, /^app\/_layout\.tsx$/, /^app\/\(app\)\/life\/_layout\.tsx$/,
  /^supabase\/migrations\/20260919/, /^supabase\/migrations\/20260921120000/, /^tests\/fixtures\/v3\//, /^app\.json$/,
  /^package(-lock)?\.json$/, /^src\/domain\/responsibility\.ts$/, /^src\/domain\/structure\.ts$/, /^src\/domain\/foundation\//, /^src\/domain\/tasks\.ts$/,
  /^src\/domain\/projectDay\.ts$/, /^src\/domain\/observations\.ts$/, /^src\/persistence\//,
];

const FORBIDDEN_MODEL = /^(Recipe|Ingredient|PantryItem|Pantry|GroceryList|GroceryCatalogItem|GroceryItem|MealIdea|MealPreference|DietProfile|DietaryProfile|FavoriteMeal|FoodInventory|Inventory|ShoppingTrip|ShoppingOrder|ShoppingList|MealHistory|MealExecution|MealConsumption|MealTemplate|NutritionProfile|Nutrition|MealLog|EatenMeal)/i;

const MEALS_LINE = 'HK-FEATURE-08 line (Meals, AUDIT-W2, STAGING-W2)';
const MEALS_REASONS = new Map(SHARED);
const OWN_LANE = 'its own lane';

/** Every later lane that explains a change to `file`: it owns the path, or it lists the file with its reason. */
const laterReasons = (file) =>
  LATER_FEATURES.flatMap((feature) => [
    ...(feature.owned.some((re) => re.test(file)) ? [{ lane: feature.id, reason: OWN_LANE }] : []),
    ...feature.shared.filter(([shared]) => shared === file).map(([, reason]) => ({ lane: feature.id, reason })),
  ]);

/**
 * Check E for one changed file. `early`: it changed on the Wave 2 line (BASE .. the checkpoint), which is Meals-era — only a
 * Meals-line reason (OWNED / SHARED) explains that, and a PROTECTED file must not have changed there. `late`: its status since the
 * checkpoint, or null — a change made by a later lane or the integration, which only a later lane's reason explains (a Meals reason
 * there would be a misattribution). A file can be both, and then needs both.
 */
function account(file, status, early, late) {
  const findings = [];
  const later = late ? laterReasons(file) : [];
  const summary = (reasons) => ({ lanes: reasons.map((r) => r.lane), reason: reasons.map((r) => r.reason).join(' | ') });
  if (late && later.length === 0) findings.push(`E: changed after the integration checkpoint with no later lane's reason: ${late} ${file}`);
  if (OWNED.some((re) => re.test(file))) return { findings, shared: null, mealsFile: late && later.length > 0 ? { file, ...summary(later) } : null };
  if (early && PROTECTED.some((re) => re.test(file))) return { findings: [...findings, `E: PROTECTED file changed on the Wave 2 line: ${file}`], shared: null, mealsFile: null };
  if (early && !MEALS_REASONS.has(file)) findings.push(`E: unexplained shared-file change on the Wave 2 line: ${status} ${file}`);
  if (later.length > 0 && later.every((r) => r.reason === OWN_LANE)) return { findings, shared: null, mealsFile: null }; // a later lane's own file
  const reasons = [...(early && MEALS_REASONS.has(file) ? [{ lane: MEALS_LINE, reason: MEALS_REASONS.get(file) }] : []), ...later];
  return { findings, shared: reasons.length > 0 ? { file, status, ...summary(reasons) } : null, mealsFile: null };
}

/**
 * Check H, as a rule over facts (no git here, so it can be held to cases the real tree does not contain).
 *
 *   lanes[]: { id, branch, base, shared: [file], present, baseProved, changed: Set<file>, versions: Map<file, blob>,
 *              baseVersions: Map<file, blob> | null }   — every lane that names a branch
 *   checkpointVersions: Map<file, blob>, held: [[file, blob]] — each integration-claimed file as the working tree holds it
 *
 * 1. A lane may explain only what its own history changed. Each `shared` file must be in `changed` — which is measured from the
 *    checkpoint for a parallel lane and from its base for a stacked one, so a stacked lane cannot claim what the line had already
 *    done before it forked.
 * 2. A file the integration claims must be held here in a version nobody else made. A witness that holds the exact version refutes
 *    the claim: the checkpoint, and EVERY parallel lane's branch — merged into HEAD or not. (Skipping a branch because it is
 *    already in HEAD's history would drop every merged lane, which is nearly all of them, and with them the check.)
 * 3. A stacked lane is a witness only for what it changed itself. When it is the one holding the working version, it made that
 *    version ON TOP of the line, so the integration's claim is judged where the lane started: the version at its base must in
 *    turn be one nobody else made. If the file did not exist there, or a witness already held that version, the integration never
 *    changed it and the claim is false.
 * 4. A lane whose branch is not present is reported as unverified, never as a pass; a stacked base that cannot be proved is a
 *    finding, and that lane inherits nothing.
 */
function laneRegister({ checkpoint, checkpointVersions, lanes, held }) {
  const overclaims = [];
  const unverified = [];
  // [who, the versions they answer for, where a stacked lane started (null: a parallel witness)]
  const witnesses = [[checkpoint, checkpointVersions, null]];

  for (const lane of lanes) {
    if (!lane.present) {
      unverified.push(lane.id);
      continue;
    }
    if (!lane.baseProved) {
      overclaims.push(`${lane.id} declares base ${lane.base}, which is not a commit of this line that ${lane.branch} grew from`);
      continue;
    }
    for (const file of lane.shared) if (!lane.changed.has(file)) overclaims.push(`${lane.id} claims ${file}, which ${lane.branch} never changed`);
    if (lane.baseVersions === null) {
      witnesses.push([lane.branch, lane.versions, null]);
    } else {
      const own = new Map([...lane.versions].filter(([file, blob]) => lane.baseVersions.get(file) !== blob));
      witnesses.push([lane.branch, own, lane.baseVersions]);
    }
  }

  for (const [file, blob] of held) {
    let version = blob;
    // Each step moves to an earlier point on the line; the bound only guards against a register that contradicts itself.
    for (let step = 0; step <= witnesses.length; step++) {
      const holder = witnesses.find(([, map]) => map.get(file) === version);
      if (!holder) break; // nobody else made this version: it is the integration's own
      const [who, , startedFrom] = holder;
      if (startedFrom === null) {
        overclaims.push(
          version === blob
            ? `the integration claims ${file}, but ${who} already holds this exact version`
            : `the integration claims ${file}, but only a stacked lane changed it: beneath that lane, ${who} already held the line's version`
        );
        break;
      }
      version = startedFrom.get(file);
      if (version === undefined) {
        overclaims.push(`the integration claims ${file}, but ${who} created it`);
        break;
      }
    }
  }
  return { overclaims, unverified };
}

function changedFiles(from = BASE) {
  const files = new Map();
  for (const line of git('diff', '--name-status', from).split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    files.set(parts[parts.length - 1], parts[0][0]);
  }
  for (const file of git('ls-files', '--others', '--exclude-standard').split('\n')) if (file.trim()) files.set(file.trim(), 'A');
  return files;
}

const schemaNames = (text) => new Set([...text.matchAll(/export const (\w+Schema)\s*=/g)].map((m) => m[1]));
const declaredNames = (text) => [...text.matchAll(/export\s+(?:interface|type|class|const|function)\s+(\w+)/g)].map((m) => m[1]);

function blockKeys(text, header) {
  const start = text.indexOf(header);
  if (start < 0) return null;
  const rest = text.slice(start + header.length);
  const end = rest.search(/\n\}\)/);
  const body = end < 0 ? rest : rest.slice(0, end);
  return new Set([...body.matchAll(/^ {2}(?:\.\.\.)?(\w+)/gm)].map((m) => m[1]));
}

const arrayItems = (text, name) => {
  const m = text.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`));
  return m ? new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])) : null;
};
const diff = (before, after) => ({ added: [...after].filter((x) => !before.has(x)).sort(), removed: [...before].filter((x) => !after.has(x)).sort() });

function scan() {
  const findings = [];
  const facts = {};
  const changed = changedFiles();
  const CHECKPOINT = INTEGRATION_CHECKPOINTS[INTEGRATION_CHECKPOINTS.length - 1];
  // Who could have made a change: the Wave 2 line (Meals era) between BASE and the checkpoint, a later lane after it. Both can hold.
  const onWave2Line = new Set(git('diff', '--name-only', BASE, CHECKPOINT).split('\n').filter(Boolean));
  const sinceCheckpoint = changedFiles(CHECKPOINT);
  const laterMigrations = new Set(LATER_FEATURES.flatMap((feature) => feature.migrations));
  const laterSchemas = new Set(LATER_FEATURES.flatMap((feature) => feature.schemas));
  const laterRoots = new Set(LATER_FEATURES.flatMap((feature) => feature.rootCollections));
  const laterKinds = new Set(LATER_FEATURES.flatMap((feature) => feature.syncKinds));
  // Life Intelligence Phase III WP9 (documented scan expansion): a later lane may name EXACT MealPlanEntry fields its own registered
  // migration adds. B still requires slot and status, and still fails on any field no lane names.
  const laterMealFields = LATER_FEATURES.flatMap((feature) => feature.mealFields ?? []);
  facts.laterFeatures = LATER_FEATURES.map((feature) => feature.id);

  // A. new migrations (a registered later feature's own migration is its lane, not Meals')
  const newMigrations = [...changed].filter(([f, s]) => s === 'A' && /^supabase\/migrations\/.+\.sql$/.test(f) && !laterMigrations.has(f)).map(([f]) => f);
  facts.newMigrations = newMigrations;
  if (newMigrations.length !== 1 || newMigrations[0] !== F08_MIGRATION) findings.push(`A: new migrations must be exactly ${F08_MIGRATION}, found [${newMigrations.join(', ')}]`);

  // B. new durable domain types
  const baseDomain = gitOk('ls-tree', '-r', '--name-only', BASE, 'src/domain').out.split('\n').filter((f) => /\.ts$/.test(f));
  const nowDomain = [...new Set([...baseDomain, ...[...changed].filter(([f]) => /^src\/domain\/.*\.ts$/.test(f)).map(([f]) => f)])];
  const baseSchemas = new Set(baseDomain.flatMap((f) => [...schemaNames(atBase(f))]));
  const nowSchemas = new Set(nowDomain.flatMap((f) => [...schemaNames(now(f))]));
  const rawSchemaDiff = diff(baseSchemas, nowSchemas);
  const schemaDiff = { added: rawSchemaDiff.added.filter((name) => !laterSchemas.has(name)), removed: rawSchemaDiff.removed };
  facts.newDurableSchemas = schemaDiff.added;
  if (schemaDiff.added.length > 0 || schemaDiff.removed.length > 0) findings.push(`B: durable domain schemas changed: +[${schemaDiff.added}] -[${schemaDiff.removed}]`);
  const header = 'export const MealPlanEntrySchema = z.strictObject({';
  const baseFields = blockKeys(atBase('src/domain/state.ts'), header);
  const nowFields = blockKeys(now('src/domain/state.ts'), header);
  const fieldDiff = baseFields && nowFields ? diff(baseFields, nowFields) : { added: ['?'], removed: ['?'] };
  facts.mealPlanEntryFieldsAdded = fieldDiff.added;
  const expectedMealFields = ['slot', 'status', ...laterMealFields].sort();
  if (JSON.stringify(fieldDiff.added) !== JSON.stringify(expectedMealFields) || fieldDiff.removed.length > 0) findings.push(`B: MealPlanEntry must gain exactly [${expectedMealFields}]; +[${fieldDiff.added}] -[${fieldDiff.removed}]`);

  // C. new tables and durable collections
  const createTables = newMigrations.flatMap((f) => [...now(f).replace(/--.*$/gm, '').matchAll(/CREATE\s+TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?(\w+)/gi)].map((m) => m[1]));
  facts.newTables = createTables;
  if (createTables.length > 0) findings.push(`C: new tables: ${createTables}`);
  const rootHeader = 'export const AppStateSchema = z.strictObject({';
  const rawRootDiff = diff(blockKeys(atBase('src/domain/state.ts'), rootHeader) ?? new Set(), blockKeys(now('src/domain/state.ts'), rootHeader) ?? new Set());
  const rootDiff = { added: rawRootDiff.added.filter((key) => !laterRoots.has(key)), removed: rawRootDiff.removed };
  facts.newRootCollections = rootDiff.added;
  if (rootDiff.added.length > 0 || rootDiff.removed.length > 0) findings.push(`C: AppState root keys changed: +[${rootDiff.added}] -[${rootDiff.removed}]`);

  // D. new sync kinds (a registered later lane's own kinds are its lane). A kind registered through the foundation manifest is a sync
  // kind exactly as a core one is; reading only CORE_SYNC_KINDS left every manifest kind invisible here (HK13-D22).
  const syncKindsIn = (read) => new Set([
    ...(arrayItems(read('src/domain/sync/syncTypes.ts'), 'CORE_SYNC_KINDS') ?? []),
    ...(arrayItems(read('src/domain/sync/foundationSpecs.ts'), 'FOUNDATION_KIND_NAMES') ?? []),
  ]);
  const rawKindDiff = diff(syncKindsIn(atBase), syncKindsIn(now));
  const kindDiff = { added: rawKindDiff.added.filter((kind) => !laterKinds.has(kind)), removed: rawKindDiff.removed };
  facts.newSyncKinds = kindDiff.added;
  // What the registered lanes added, as seen here: proof the scan sees every sync kind, manifest ones included.
  facts.laterSyncKinds = rawKindDiff.added.filter((kind) => laterKinds.has(kind));
  if (kindDiff.added.length > 0 || kindDiff.removed.length > 0) findings.push(`D: sync kinds changed: +[${kindDiff.added}] -[${kindDiff.removed}]`);

  // E. every change accounted for by who could have made it (see account() below).
  facts.sharedFileChanges = [];
  facts.laterChangesToMealsFiles = [];
  for (const [file, status] of changed) {
    const verdict = account(file, status, onWave2Line.has(file), sinceCheckpoint.get(file) ?? null);
    findings.push(...verdict.findings);
    if (verdict.shared) facts.sharedFileChanges.push(verdict.shared);
    if (verdict.mealsFile) facts.laterChangesToMealsFiles.push(verdict.mealsFile);
  }
  facts.mealsLine = MEALS_LINE;

  // F. a second durable Meals model, by declared name and by table name, in every new or changed source file
  const sourceFiles = [...changed].filter(([f]) => /^(src\/.*\.(ts|tsx)|supabase\/migrations\/.*\.sql)$/.test(f)).map(([f]) => f);
  const second = [];
  for (const file of sourceFiles) {
    const text = now(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '').replace(/^\s*\/\/.*$/gm, '');
    for (const name of declaredNames(text)) if (FORBIDDEN_MODEL.test(name.replace(/Schema$/, ''))) second.push(`${file}: ${name}`);
    for (const m of text.matchAll(/CREATE\s+TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?(\w+)/gi)) if (FORBIDDEN_MODEL.test(m[1].replace(/_/g, ''))) second.push(`${file}: table ${m[1]}`);
    if (FORBIDDEN_MODEL.test(path.basename(file).replace(/\.\w+$/, '')) && !/^src\/features\/meals\//.test(file)) second.push(`${file}: file name`);
  }
  facts.secondModels = second;
  if (second.length > 0) findings.push(`F: a second durable Meals model: ${second.join('; ')}`);

  // G. sibling imports: by import scan, and by ancestry
  const ownSources = [...changed].filter(([f]) => /^src\/features\/meals\/.*\.(ts|tsx)$/.test(f) || f === 'src/domain/meals.ts').map(([f]) => f);
  const ALLOWED_FEATURES = new Set(['meals', 'life', 'today']);
  const badImports = [];
  for (const file of ownSources) {
    for (const m of now(file).matchAll(/from\s+'(\.[^']*)'/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]));
      const feature = target.match(/^src\/features\/([^/]+)/);
      if (feature && !ALLOWED_FEATURES.has(feature[1])) badImports.push(`${file} -> ${m[1]}`);
    }
  }
  facts.siblingImports = badImports;
  if (badImports.length > 0) findings.push(`G: imports outside the baseline features: ${badImports.join('; ')}`);
  const ancestry = [];
  // `feature/*`, not `feature/0*`: a Feature 10+ branch reaching HEAD unregistered is exactly what this asks about. A registered later
  // lane's branch is merged into this line on purpose, and everything it changed is accounted for above (checks A-E) and below (H).
  const laneBranches = new Set(LATER_FEATURES.map((feature) => feature.branch).filter(Boolean));
  // The branch being scanned is the line under test, not a sibling reaching it (a CI push checkout and a developer's own branch both create a
  // local `feature/*` ref at HEAD). It is exempt exactly as `feature/08-meals-os` is; every OTHER branch is still judged by ancestry.
  const checkedOut = gitOk('rev-parse', '--abbrev-ref', 'HEAD').out.trim();
  for (const branch of git('branch', '--list', 'feature/*', 'validate/*', 'audit/hk-*').split('\n').map((b) => b.replace(/^[*+ ]+/, '').trim()).filter(Boolean)) {
    if (branch === 'feature/08-meals-os' || isLineUnderTest(branch, checkedOut) || laneBranches.has(branch)) continue;
    const tip = git('rev-parse', branch).trim();
    // Pass A explicitly imports this reviewed immutable Premium tip. A later tip or another branch remains a sibling violation.
    if (isReviewedPremiumImport(branch, tip, gitOk('merge-base', '--is-ancestor', tip, 'HEAD').ok)) continue;
    if (gitOk('merge-base', '--is-ancestor', tip, 'HEAD').ok) {
      // A tip at or below the baseline is the baseline's own history (IR01 forked from an audit tip); only history ABOVE it is a sibling.
      if (!gitOk('merge-base', '--is-ancestor', tip, BASE).ok) ancestry.push(`${branch} (${tip.slice(0, 7)}) is an ancestor of HEAD`);
      continue;
    }
    const mergeBase = gitOk('merge-base', 'HEAD', tip).out.trim();
    // History shared only up to a certified integration checkpoint is the integration line itself (every Wave 3/4 feature branches
    // from it), not a sibling reaching HEAD. Anything shared ABOVE the checkpoint still is.
    // Account deletion starts at the assignment's recorded integration ENTRY. A sibling
    // may advance from that same entry; that does not import its later work here.
    // Keep the exact boundary: sharing any commit above ENTRY still fails.
    const assignmentEntry = 'ad72ccd5b517a83bde5e7bbf3bf658193a667b82';
    const integrationHistory = mergeBase && (mergeBase === assignmentEntry || INTEGRATION_CHECKPOINTS.some((checkpoint) => gitOk('merge-base', '--is-ancestor', mergeBase, checkpoint).ok));
    if (mergeBase && !integrationHistory && !gitOk('merge-base', '--is-ancestor', mergeBase, BASE).ok) ancestry.push(`${branch}: shares history with HEAD above the baseline (${mergeBase.slice(0, 7)})`);
  }
  facts.siblingAncestry = ancestry;
  if (ancestry.length > 0) findings.push(`G: sibling history reaches HEAD: ${ancestry.join('; ')}`);

  // H. the register is true. A lane may explain only what its own history changed, or a claim could hide another change behind it:
  // every file a feature lane lists as shared must differ between the checkpoint and that lane's branch, and every file the
  // integration lists must be held here in a version that neither the checkpoint nor any lane branch holds (the integration's own
  // union, reconciliation or repair). A lane whose branch is not present locally is reported as unverified, not as a pass.
  //
  // A lane is PARALLEL by default: forked from the checkpoint and merged back. A lane may instead be STACKED — forked from a later
  // commit of this line, which it declares as `base`. A stacked lane inherits every version the line held at its base, so its
  // branch holding a version proves nothing about who made it; only what it changed AFTER its base is its own. The declaration is
  // proved here, never trusted: the base must be a commit of this line (the checkpoint is its ancestor) that the lane's branch
  // grew from. Everything else — the facts gathered below, the rule itself — is `laneRegister`, which the tests hold to its
  // known-invalid cases on data the real tree does not exercise.
  const isCommit = (rev) => gitOk('rev-parse', '--verify', '--quiet', `${rev}^{commit}`).ok;
  const isAncestor = (older, newer) => gitOk('merge-base', '--is-ancestor', older, newer).ok;
  const integrationFiles = [...new Set(LATER_FEATURES.filter((feature) => feature.branch === null).flatMap((feature) => feature.shared.map(([file]) => file)))];
  const versions = (rev) =>
    integrationFiles.length === 0
      ? new Map()
      : new Map(git('ls-tree', '-r', rev, '--', ...integrationFiles).split('\n').filter(Boolean).map((line) => [line.split('\t')[1], line.split(/\s+/)[2]]));
  const lanes = LATER_FEATURES.filter((feature) => feature.branch !== null).map((feature) => {
    const lane = { id: feature.id, branch: feature.branch, base: feature.base ?? null, shared: feature.shared.map(([file]) => file) };
    if (!isCommit(feature.branch)) return { ...lane, present: false };
    const baseProved = !feature.base || (isCommit(feature.base) && isAncestor(CHECKPOINT, feature.base) && isAncestor(feature.base, feature.branch));
    if (!baseProved) return { ...lane, present: true, baseProved: false };
    return {
      ...lane,
      present: true,
      baseProved: true,
      // What the lane's own history changed: since the checkpoint for a parallel lane, since its base for a stacked one.
      changed: new Set(git('diff', '--name-only', feature.base ?? CHECKPOINT, feature.branch).split('\n').filter(Boolean)),
      versions: versions(feature.branch),
      baseVersions: feature.base ? versions(feature.base) : null,
    };
  });
  // Only a file in the working tree has a version to compare: a registered device-local file (never committed, absent from a
  // clean checkout or CI) cannot be held by any branch, and `git hash-object` is fatal on a path that does not exist.
  const inTree = integrationFiles.filter((file) => fs.existsSync(path.join(ROOT, file)));
  const here = inTree.length > 0 ? git('hash-object', '--', ...inTree).split('\n').filter(Boolean) : [];
  const register = laneRegister({ checkpoint: CHECKPOINT, checkpointVersions: versions(CHECKPOINT), lanes, held: inTree.map((file, i) => [file, here[i]]) });
  facts.unverifiedLanes = register.unverified;
  const overclaims = register.overclaims;
  facts.laneOverclaims = overclaims;
  if (overclaims.length > 0) findings.push(`H: a lane explains a change it did not make: ${overclaims.join('; ')}`);

  return { ok: findings.length === 0, base: BASE, findings, facts };
}

/** The checked-out branch is the line being scanned. `git rev-parse --abbrev-ref HEAD` answers "HEAD" when detached: then nothing is exempt. */
function isLineUnderTest(branch, checkedOut) {
  return checkedOut !== '' && checkedOut !== 'HEAD' && branch === checkedOut;
}

function isReviewedPremiumImport(branch, tip, reachable) {
  return reachable && branch === 'feature/herkeys-premium-stage1' && tip === 'e4462d2a5cb42706a8523f6ba45248ee9396d02e';
}

// Required (not run) by tests/meals/boundary.test.mjs, which holds account() to its rules on files the real tree does not exercise.
module.exports = { account, laneRegister, LATER_FEATURES, MEALS_LINE, isLineUnderTest, isReviewedPremiumImport };
if (require.main !== module) return;

const result = scan();
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log('HK-FEATURE-08 semantic-boundary scan against', BASE.slice(0, 7));
  console.log('  A new migrations           :', result.facts.newMigrations.join(', ') || 'none');
  console.log('  B new durable schemas      :', result.facts.newDurableSchemas.join(', ') || 'none', '| MealPlanEntry fields added:', result.facts.mealPlanEntryFieldsAdded.join(', ') || 'none');
  console.log('  C new tables / collections :', [...result.facts.newTables, ...result.facts.newRootCollections].join(', ') || 'none');
  console.log('  D new sync kinds           :', result.facts.newSyncKinds.join(', ') || 'none');
  console.log(`  E shared-file changes      : ${result.facts.sharedFileChanges.length} files, each mapped to a permitted reason`);
  console.log('  F second Meals models      :', result.facts.secondModels.join(', ') || 'none');
  console.log('  G sibling imports/ancestry :', [...result.facts.siblingImports, ...result.facts.siblingAncestry].join(', ') || 'none');
  console.log('  H lane register            :', result.facts.laneOverclaims.join(', ') || 'true',
    result.facts.unverifiedLanes.length > 0 ? `| unverified (branch not present): ${result.facts.unverifiedLanes.join(', ')}` : '');
  console.log(result.ok ? '\nRESULT: PASS' : `\nRESULT: FAIL\n  ${result.findings.join('\n  ')}`);
}
// Not process.exit(): on a Linux pipe the process would exit while the (large) --json output is still being written, and the reader would
// see it cut off mid-string. Setting the code lets stdout drain first.
process.exitCode = result.ok ? 0 : 1;
